import { apiRequest } from "./client";
import { supabase } from "@/integrations/supabase/client";
import { currentActor, newId, recordAudit, toJson } from "./db";

export const PRODUCT_DOCUMENT_BUCKET = "product-documents";
export const MAX_PRODUCT_DOCUMENT_BYTES = 25 * 1024 * 1024;

export const PRODUCT_DOCUMENT_CATEGORIES = [
  { value: "SMPC", label: "SmPC" },
  { value: "NAFDAC_REGISTRATION_CERTIFICATE", label: "NAFDAC Registration Certificate" },
  { value: "PATIENT_INFORMATION_LEAFLET", label: "Patient Information Leaflet" },
  { value: "PREVIOUS_PSUR", label: "Previous PSUR" },
  { value: "RISK_MANAGEMENT_PLAN", label: "Risk Management Plan (RMP)" },
  { value: "OTHER", label: "Other" },
] as const;

export type ProductDocumentCategory = (typeof PRODUCT_DOCUMENT_CATEGORIES)[number]["value"];

export interface ProductDocumentVersion {
  id: string;
  organizationId: string;
  documentId: string;
  versionNumber: number;
  originalFilename: string;
  storagePath: string;
  mimeType: string;
  fileExtension: string;
  fileSizeBytes: number;
  sha256Hash?: string;
  uploadStatus: "UPLOADING" | "UPLOADED" | "FAILED";
  uploadedBy?: string;
  createdAt: string;
  completedAt?: string;
}

export interface ProductDocument {
  id: string;
  organizationId: string;
  productId: string;
  title: string;
  category: ProductDocumentCategory;
  description?: string;
  currentVersionId?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
  versions: ProductDocumentVersion[];
}

export interface ProductDocumentProcessingStatus {
  documentId: string;
  documentVersionId: string;
  jobStatus: "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
  jobType?: string;
  psurScheduleStatus?: "CREATED" | "EXISTING" | "CONFLICT" | "NEEDS_EVIDENCE" | "NOT_APPLICABLE";
  extractionStatus?:
    "QUEUED" | "PROCESSING" | "COMPLETED" | "PARTIAL" | "FAILED" | "SCANNED_TEXT_NOT_FOUND";
  errorMessage?: string;
}

export interface ProductDocumentExtractionField {
  extractionId: string;
  documentId: string;
  documentVersionId: string;
  fieldKey: string;
  proposedValue: unknown;
  existingValue?: unknown;
  confidence?: number;
  reviewStatus: "UNREVIEWED" | "APPROVED" | "REJECTED" | "CONFLICT";
}

export function retryQueueIndexes(queue: UploadQueueItem[], retryFailedOnly: boolean): number[] {
  return queue
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => (retryFailedOnly ? item.status === "failed" : item.status !== "success"))
    .map(({ index }) => index);
}

export interface UploadQueueItem {
  file: File;
  title: string;
  category: ProductDocumentCategory;
  status: "queued" | "uploading" | "success" | "failed";
  error?: string;
}

const MIME_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "image/png",
  "image/jpeg",
]);

export function isExpectedProductDocumentStoragePath(
  organizationId: string,
  productId: string,
  documentId: string,
  versionId: string,
  storagePath: string,
): boolean {
  const prefix = `${organizationId}/${productId}/${documentId}/${versionId}/`;
  return storagePath.startsWith(prefix) && storagePath.length > prefix.length;
}

export function validateProductDocumentFile(file: File): string | null {
  if (file.size <= 0) return "The selected file is empty.";
  if (file.size > MAX_PRODUCT_DOCUMENT_BYTES) return "Files must be 25 MB or smaller.";
  if (!MIME_TYPES.has(file.type)) return "Unsupported file type.";

  const extension = file.name.includes(".")
    ? (file.name.split(".").pop()?.toLowerCase() ?? "")
    : "";
  if (!["pdf", "doc", "docx", "xls", "xlsx", "png", "jpg", "jpeg"].includes(extension)) {
    return "Unsupported file extension.";
  }
  return null;
}

function fileExtension(file: File): string {
  const extension = file.name.includes(".")
    ? (file.name.split(".").pop()?.toLowerCase() ?? "")
    : "";
  return extension || "bin";
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  return fallback;
}

async function cleanupFailedUpload(
  documentId: string,
  versionId: string,
  storagePath: string,
): Promise<void> {
  const cleanupErrors: string[] = [];

  const { error: storageError } = await supabase.storage
    .from(PRODUCT_DOCUMENT_BUCKET)
    .remove([storagePath]);
  if (storageError) cleanupErrors.push(`Storage cleanup failed: ${storageError.message}`);

  const { error: rpcError } = await supabase.rpc("cancel_product_document_upload", {
    p_document_id: documentId,
    p_version_id: versionId,
  });
  if (rpcError) cleanupErrors.push(`Metadata cancellation failed: ${rpcError.message}`);

  if (cleanupErrors.length > 0) {
    throw new Error(cleanupErrors.join(" | "));
  }
}

async function sha256File(file: File): Promise<string | undefined> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return undefined;
  }
}

async function readOrganizationId(productId: string): Promise<string> {
  const { data, error } = await supabase
    .from("pv_products")
    .select("organization_id")
    .eq("id", productId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.organization_id) throw new Error("The product organization could not be determined.");
  return data.organization_id;
}

function fromVersionRow(row: Record<string, unknown>): ProductDocumentVersion {
  const sha256Hash = row["sha256_hash"] ? String(row["sha256_hash"]) : undefined;
  const uploadedBy = row["uploaded_by"] ? String(row["uploaded_by"]) : undefined;
  const completedAt = row["completed_at"] ? String(row["completed_at"]) : undefined;
  return {
    id: String(row["id"]),
    organizationId: String(row["organization_id"]),
    documentId: String(row["document_id"]),
    versionNumber: Number(row["version_number"]),
    originalFilename: String(row["original_filename"]),
    storagePath: String(row["storage_path"]),
    mimeType: String(row["mime_type"]),
    fileExtension: String(row["file_extension"]),
    fileSizeBytes: Number(row["file_size_bytes"]),
    uploadStatus: row["upload_status"] as ProductDocumentVersion["uploadStatus"],
    createdAt: String(row["created_at"]),
    ...(sha256Hash ? { sha256Hash } : {}),
    ...(uploadedBy ? { uploadedBy } : {}),
    ...(completedAt ? { completedAt } : {}),
  };
}

export const productDocuments = {
  list: async (productId: string): Promise<ProductDocument[]> => {
    const organizationId = await readOrganizationId(productId);
    const { data: documentRows, error: documentError } = await supabase
      .from("pv_product_documents")
      .select(
        "id,organization_id,product_id,title,category,description,current_version_id,created_by,created_at,updated_at",
      )
      .eq("organization_id", organizationId)
      .eq("product_id", productId)
      .order("created_at", { ascending: false });
    if (documentError) throw new Error(documentError.message);

    const documentIds = (documentRows ?? []).map((row) => row.id);
    if (documentIds.length === 0) return [];

    const { data: versionRows, error: versionError } = await supabase
      .from("pv_product_document_versions")
      .select(
        "id,organization_id,document_id,version_number,original_filename,storage_path,mime_type,file_extension,file_size_bytes,sha256_hash,upload_status,uploaded_by,created_at,completed_at",
      )
      .eq("organization_id", organizationId)
      .in("document_id", documentIds)
      .order("document_id")
      .order("version_number", { ascending: false });
    if (versionError) throw new Error(versionError.message);

    const versionsByDocument = new Map<string, ProductDocumentVersion[]>();
    for (const row of versionRows ?? []) {
      const version = fromVersionRow(row as unknown as Record<string, unknown>);
      const versions = versionsByDocument.get(version.documentId) ?? [];
      versions.push(version);
      versionsByDocument.set(version.documentId, versions);
    }

    return (documentRows ?? []).map((row) => {
      const description = row["description"] ? String(row["description"]) : undefined;
      const currentVersionId = row["current_version_id"]
        ? String(row["current_version_id"])
        : undefined;
      const createdBy = row["created_by"] ? String(row["created_by"]) : undefined;
      return {
        id: String(row["id"]),
        organizationId: String(row["organization_id"]),
        productId: String(row["product_id"]),
        title: String(row["title"]),
        category: row["category"] as ProductDocumentCategory,
        createdAt: String(row["created_at"]),
        updatedAt: String(row["updated_at"]),
        versions: versionsByDocument.get(String(row["id"])) ?? [],
        ...(description ? { description } : {}),
        ...(currentVersionId ? { currentVersionId } : {}),
        ...(createdBy ? { createdBy } : {}),
      };
    });
  },

  uploadInitial: async (input: {
    productId: string;
    title: string;
    category: ProductDocumentCategory;
    description?: string;
    file: File;
  }): Promise<ProductDocument> => {
    const validationError = validateProductDocumentFile(input.file);
    if (validationError) throw new Error(validationError);

    const organizationId = await readOrganizationId(input.productId);
    const actor = currentActor();
    const documentId = newId("pdoc");

    const { data: documentRows, error: documentError } = await supabase
      .from("pv_product_documents")
      .insert({
        id: documentId,
        organization_id: organizationId,
        product_id: input.productId,
        title: input.title.trim(),
        category: input.category,
        description: input.description?.trim() || null,
        current_version_id: null,
        created_by: actor.name,
      })
      .select(
        "id,organization_id,product_id,title,category,description,current_version_id,created_by,created_at,updated_at",
      )
      .limit(1);
    if (documentError) throw new Error(documentError.message);

    const versionId = newId("pdocv");
    const extension = fileExtension(input.file);
    const storagePath = `${organizationId}/${input.productId}/${documentId}/${versionId}/${crypto.randomUUID()}.${extension}`;
    const sha256Hash = await sha256File(input.file);

    const { error: versionError } = await supabase.from("pv_product_document_versions").insert({
      id: versionId,
      organization_id: organizationId,
      document_id: documentId,
      version_number: 1,
      original_filename: input.file.name,
      storage_path: storagePath,
      mime_type: input.file.type,
      file_extension: extension,
      file_size_bytes: input.file.size,
      sha256_hash: sha256Hash ?? null,
      upload_status: "UPLOADING",
      uploaded_by: actor.name,
    });
    if (versionError) {
      throw new Error(`Version metadata creation failed: ${versionError.message}`);
    }

    let completed = false;
    try {
      const { error: uploadError } = await supabase.storage
        .from(PRODUCT_DOCUMENT_BUCKET)
        .upload(storagePath, input.file, { contentType: input.file.type, upsert: false });
      if (uploadError) throw uploadError;

      const { error: completeError } = await supabase.rpc("complete_product_document_version", {
        p_document_id: documentId,
        p_version_id: versionId,
      });
      if (completeError) throw completeError;
      completed = true;
      try {
        const { error: enqueueError } = await supabase.rpc("enqueue_product_document_processing", {
          p_document_id: documentId,
          p_version_id: versionId,
        });
        if (enqueueError) throw enqueueError;
        await apiRequest("/api/ai/product-documents/process-version", {
          method: "POST", body: { document_version_id: versionId },
        });
      } catch (enqueueError) {
        console.error("Product document processing could not be queued", enqueueError);
      }

      try {
        await recordAudit({
          action: "PRODUCT_DOCUMENT_CREATED",
          entity: "ProductDocument",
          entityId: documentId,
          newValue: `${input.title} (${input.category})`,
          reason: `Product document uploaded for product ${input.productId}`,
        });
        await recordAudit({
          action: "PRODUCT_DOCUMENT_VERSION_UPLOADED",
          entity: "ProductDocumentVersion",
          entityId: versionId,
          newValue: `${input.file.name}, version 1`,
          reason: `Initial product document version uploaded for ${documentId}`,
        });
      } catch (auditError) {
        console.error("Product document audit logging failed after successful upload", auditError);
      }

      const now = new Date().toISOString();
      return {
        id: documentId,
        organizationId,
        productId: input.productId,
        title: input.title.trim(),
        category: input.category,
        currentVersionId: versionId,
        createdBy: actor.name,
        createdAt: now,
        updatedAt: now,
        versions: [
          {
            id: versionId,
            organizationId,
            documentId,
            versionNumber: 1,
            originalFilename: input.file.name,
            storagePath,
            mimeType: input.file.type,
            fileExtension: extension,
            fileSizeBytes: input.file.size,
            uploadStatus: "UPLOADED",
            uploadedBy: actor.name,
            createdAt: now,
            completedAt: now,
            ...(sha256Hash ? { sha256Hash } : {}),
          },
        ],
        ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      };
    } catch (error) {
      if (completed)
        throw new Error(errorMessage(error, "The document upload could not be finalized."));
      try {
        await cleanupFailedUpload(documentId, versionId, storagePath);
      } catch (cleanupError) {
        throw new Error(
          `${errorMessage(error, "The document upload failed.")}. Cleanup failed: ${errorMessage(cleanupError, "Unknown cleanup error")}`,
        );
      }
      throw new Error(errorMessage(error, "The document upload failed."));
    }
  },

  replaceVersion: async (input: {
    documentId: string;
    file: File;
  }): Promise<ProductDocumentVersion> => {
    const validationError = validateProductDocumentFile(input.file);
    if (validationError) throw new Error(validationError);

    const { data: document, error: documentError } = await supabase
      .from("pv_product_documents")
      .select("id,organization_id,product_id,current_version_id")
      .eq("id", input.documentId)
      .maybeSingle();
    if (documentError) throw new Error(documentError.message);
    if (!document) throw new Error("Product document not found.");

    const actor = currentActor();
    const versionId = newId("pdocv");
    const extension = fileExtension(input.file);
    const storagePath = `${document.organization_id}/${document.product_id}/${document.id}/${versionId}/${crypto.randomUUID()}.${extension}`;
    const sha256Hash = await sha256File(input.file);

    const { error: versionError } = await supabase.from("pv_product_document_versions").insert({
      id: versionId,
      organization_id: document.organization_id,
      document_id: document.id,
      version_number: 1,
      original_filename: input.file.name,
      storage_path: storagePath,
      mime_type: input.file.type,
      file_extension: extension,
      file_size_bytes: input.file.size,
      sha256_hash: sha256Hash ?? null,
      upload_status: "UPLOADING",
      uploaded_by: actor.name,
    });
    if (versionError) throw new Error(versionError.message);

    let completed = false;
    try {
      const { error: uploadError } = await supabase.storage
        .from(PRODUCT_DOCUMENT_BUCKET)
        .upload(storagePath, input.file, { contentType: input.file.type, upsert: false });
      if (uploadError) throw uploadError;

      const { error: completeError } = await supabase.rpc("complete_product_document_version", {
        p_document_id: document.id,
        p_version_id: versionId,
      });
      if (completeError) throw completeError;
      completed = true;
      try {
        const { error: enqueueError } = await supabase.rpc("enqueue_product_document_processing", {
          p_document_id: document.id,
          p_version_id: versionId,
        });
        if (enqueueError) throw enqueueError;
        await apiRequest("/api/ai/product-documents/process-version", {
          method: "POST", body: { document_version_id: versionId },
        });
      } catch (enqueueError) {
        console.error("Replacement product document processing could not be queued", enqueueError);
      }

      try {
        await recordAudit({
          action: "PRODUCT_DOCUMENT_VERSION_UPLOADED",
          entity: "ProductDocumentVersion",
          entityId: versionId,
          newValue: `${input.file.name}`,
          reason: `Replacement uploaded for product document ${document.id}`,
        });
      } catch (auditError) {
        console.error(
          "Product document replacement audit logging failed after successful upload",
          auditError,
        );
      }

      const { data: versionRow, error: readError } = await supabase
        .from("pv_product_document_versions")
        .select(
          "id,organization_id,document_id,version_number,original_filename,storage_path,mime_type,file_extension,file_size_bytes,sha256_hash,upload_status,uploaded_by,created_at,completed_at",
        )
        .eq("id", versionId)
        .maybeSingle();
      if (readError) throw new Error(readError.message);
      if (!versionRow) throw new Error("The replacement version could not be read.");
      return fromVersionRow(versionRow as unknown as Record<string, unknown>);
    } catch (error) {
      if (completed)
        throw new Error(
          errorMessage(error, "The replacement completed but its metadata could not be read."),
        );
      try {
        await cleanupFailedUpload(document.id, versionId, storagePath);
      } catch (cleanupError) {
        throw new Error(
          `${errorMessage(error, "The replacement upload failed.")}. Cleanup failed: ${errorMessage(cleanupError, "Unknown cleanup error")}`,
        );
      }
      throw new Error(errorMessage(error, "The replacement upload failed."));
    }
  },

  processingStatus: async (productId: string): Promise<ProductDocumentProcessingStatus[]> => {
    const organizationId = await readOrganizationId(productId);
    const { data: jobRows, error: jobError } = await supabase
      .from("pv_product_document_jobs")
      .select("document_id,document_version_id,status,error_message,job_type,data")
      .eq("organization_id", organizationId)
      .eq("product_id", productId)
      .order("created_at", { ascending: false });
    if (jobError) throw new Error(jobError.message);

    const documentIds = Array.from(new Set((jobRows ?? []).map((row) => String(row.document_id))));
    const extractionByVersion = new Map<string, string>();
    if (documentIds.length > 0) {
      const { data: extractionRows, error: extractionError } = await supabase
        .from("pv_product_document_extractions")
        .select("document_id,document_version_id,extraction_status")
        .eq("organization_id", organizationId)
        .in("document_id", documentIds);
      if (extractionError) throw new Error(extractionError.message);
      for (const row of extractionRows ?? []) {
        extractionByVersion.set(String(row.document_version_id), String(row.extraction_status));
      }
    }

    return (jobRows ?? []).map((row) => {
      const extractionStatus = extractionByVersion.get(String(row.document_version_id)) as
        ProductDocumentProcessingStatus["extractionStatus"] | undefined;
      const jobData = row.data as { psur_schedule_status?: ProductDocumentProcessingStatus["psurScheduleStatus"] } | null;
      const psurScheduleStatus = jobData?.psur_schedule_status;
      return {
        documentId: String(row.document_id),
        documentVersionId: String(row.document_version_id),
        jobStatus: row.status as ProductDocumentProcessingStatus["jobStatus"],
        jobType: row.job_type ?? "EXTRACT_CHUNK_EMBED",
        ...(psurScheduleStatus ? { psurScheduleStatus } : {}),
        ...(extractionStatus ? { extractionStatus } : {}),
        ...(row.error_message ? { errorMessage: String(row.error_message) } : {}),
      };
    });
  },

  reviewFields: async (productId: string): Promise<ProductDocumentExtractionField[]> => {
    const organizationId = await readOrganizationId(productId);
    const { data: extractionRows, error: extractionError } = await supabase
      .from("pv_product_document_extractions")
      .select("id,document_id,document_version_id,extracted_fields,confidence,review_status")
      .eq("organization_id", organizationId)
      .eq("product_id", productId)
      .order("created_at", { ascending: false });
    if (extractionError) throw new Error(extractionError.message);

    return (extractionRows ?? []).flatMap((row) => {
      const fields = row.extracted_fields as Record<string, unknown> | null;
      if (!fields) return [];
      return Object.entries(fields)
        .filter(([key]) => key !== "conflicts")
        .map(([fieldKey, proposedValue]) => ({
          extractionId: String(row.id),
          documentId: String(row.document_id),
          documentVersionId: String(row.document_version_id),
          fieldKey,
          proposedValue,
          ...(typeof row.confidence === "number" ? { confidence: row.confidence } : {}),
          reviewStatus: row.review_status as ProductDocumentExtractionField["reviewStatus"],
        }));
    });
  },

  reviewField: async (input: {
    extractionId: string;
    fieldKey: string;
    action: "APPROVED" | "REJECTED" | "EDITED";
    approvedValue?: unknown;
    reason?: string;
  }): Promise<void> => {
    const { error } = await supabase.rpc("review_product_document_field", {
      p_extraction_id: input.extractionId,
      p_field_key: input.fieldKey,
      p_action: input.action,
      p_approved_value: toJson(input.approvedValue ?? null),
      ...(input.reason?.trim() ? { p_reason: input.reason.trim() } : {}),
    });
    if (error) throw new Error(error.message);
  },

  signedUrl: async (version: ProductDocumentVersion): Promise<string> => {
    const { data: versionRow, error: versionError } = await supabase
      .from("pv_product_document_versions")
      .select("id,document_id,organization_id,storage_path,upload_status")
      .eq("id", version.id)
      .maybeSingle();
    if (versionError) throw new Error(versionError.message);
    if (!versionRow || versionRow.upload_status !== "UPLOADED") {
      throw new Error("Only completed uploaded versions can be downloaded.");
    }

    const { data: document, error: documentError } = await supabase
      .from("pv_product_documents")
      .select("id,organization_id,product_id")
      .eq("id", versionRow.document_id)
      .maybeSingle();
    if (documentError) throw new Error(documentError.message);
    if (!document || document.organization_id !== versionRow.organization_id) {
      throw new Error("The document version is not authorised for this organisation.");
    }

    if (
      !isExpectedProductDocumentStoragePath(
        String(document.organization_id),
        String(document.product_id),
        String(document.id),
        String(versionRow.id),
        String(versionRow.storage_path),
      )
    ) {
      throw new Error("The document storage path is inconsistent.");
    }

    const { data, error } = await supabase.storage
      .from(PRODUCT_DOCUMENT_BUCKET)
      .createSignedUrl(String(versionRow.storage_path), 300);
    if (error) throw new Error(error.message);
    if (!data?.signedUrl) throw new Error("A download URL could not be created.");
    return data.signedUrl;
  },
};
