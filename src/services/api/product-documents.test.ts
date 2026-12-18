import { describe, expect, it } from "vitest";
import { vi, beforeEach } from "vitest";

const apiRequestMock = vi.fn().mockResolvedValue({ status: "RUNNING" });
vi.mock("./client", () => ({ apiRequest: (...args: unknown[]) => apiRequestMock(...args) }));
const fromMock = vi.fn();
const rpcMock = vi.fn();
const storageUploadMock = vi.fn();
const storageRemoveMock = vi.fn();
const storageSignedUrlMock = vi.fn();
const recordAuditMock = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (...args: unknown[]) => fromMock(...args),
    rpc: (...args: unknown[]) => rpcMock(...args),
    storage: {
      from: () => ({
        upload: (...args: unknown[]) => storageUploadMock(...args),
        remove: (...args: unknown[]) => storageRemoveMock(...args),
        createSignedUrl: (...args: unknown[]) => storageSignedUrlMock(...args),
      }),
    },
  },
}));

vi.mock("./db", () => ({
  currentActor: () => ({ name: "Test User", role: "PV_MANAGER" }),
  newId: (prefix: string) => `${prefix}-test`,
  recordAudit: (...args: unknown[]) => recordAuditMock(...args),
}));

import {
  MAX_PRODUCT_DOCUMENT_BYTES,
  PRODUCT_DOCUMENT_CATEGORIES,
  validateProductDocumentFile,
  retryQueueIndexes,
  isExpectedProductDocumentStoragePath,
  type UploadQueueItem,
} from "./product-documents";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("mocked product document lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps a successful completed upload when audit logging fails", async () => {
    const { productDocuments } = await import("./product-documents");

    fromMock.mockImplementation((table: string) => {
      if (table === "pv_products") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { organization_id: "org-1" }, error: null }),
            }),
          }),
        };
      }
      if (table === "pv_product_documents") {
        return {
          insert: () => ({
            select: () => ({
              limit: async () => ({
                data: [
                  {
                    id: "pdoc-test",
                    organization_id: "org-1",
                    product_id: "prod-1",
                    title: "SmPC",
                    category: "SMPC",
                    description: null,
                    current_version_id: null,
                    created_by: "Test User",
                    created_at: "2026-01-01",
                    updated_at: "2026-01-01",
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "pv_product_document_versions") {
        return { insert: async () => ({ error: null }) };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    storageUploadMock.mockResolvedValue({ data: { path: "stored" }, error: null });
    rpcMock.mockResolvedValue({ data: null, error: null });
    recordAuditMock.mockRejectedValue(new Error("audit unavailable"));

    await expect(
      productDocuments.uploadInitial({
        productId: "prod-1",
        title: "SmPC",
        category: "SMPC",
        file: new File(["pdf"], "smpc.pdf", { type: "application/pdf" }),
      }),
    ).resolves.toBeDefined();
    expect(storageUploadMock).toHaveBeenCalledOnce();
    expect(apiRequestMock).toHaveBeenCalledWith("/api/ai/product-documents/process-version", { method: "POST", body: { document_version_id: "pdocv-test" } });
  });

  it("distinguishes version metadata failure and does not call storage cleanup", async () => {
    const { productDocuments } = await import("./product-documents");

    fromMock.mockImplementation((table: string) => {
      if (table === "pv_products") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { organization_id: "org-1" }, error: null }),
            }),
          }),
        };
      }
      if (table === "pv_product_documents") {
        return {
          insert: () => ({
            select: () => ({
              limit: async () => ({
                data: [
                  {
                    id: "pdoc-test",
                    organization_id: "org-1",
                    product_id: "prod-1",
                    title: "SmPC",
                    category: "SMPC",
                    description: null,
                    current_version_id: null,
                    created_by: "Test User",
                    created_at: "2026-01-01",
                    updated_at: "2026-01-01",
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "pv_product_document_versions") {
        return { insert: async () => ({ error: { message: "version insert failed" } }) };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    await expect(
      productDocuments.uploadInitial({
        productId: "prod-1",
        title: "SmPC",
        category: "SMPC",
        file: new File(["pdf"], "smpc.pdf", { type: "application/pdf" }),
      }),
    ).rejects.toThrow("Version metadata creation failed: version insert failed");
    expect(storageRemoveMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("surfaces document creation failures before storage or metadata operations", async () => {
    const { productDocuments } = await import("./product-documents");
    fromMock.mockImplementation((table: string) => {
      if (table === "pv_products") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { organization_id: "org-1" }, error: null }),
            }),
          }),
        };
      }
      if (table === "pv_product_documents") {
        return {
          insert: () => ({
            select: () => ({
              limit: async () => ({ data: null, error: { message: "document insert failed" } }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await expect(
      productDocuments.uploadInitial({
        productId: "prod-1",
        title: "SmPC",
        category: "SMPC",
        file: new File(["pdf"], "smpc.pdf", { type: "application/pdf" }),
      }),
    ).rejects.toThrow("document insert failed");
    expect(storageUploadMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("cleans a failed storage upload and reports storage plus cleanup errors distinctly", async () => {
    const { productDocuments } = await import("./product-documents");
    fromMock.mockImplementation((table: string) => {
      if (table === "pv_products") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { organization_id: "org-1" }, error: null }),
            }),
          }),
        };
      }
      if (table === "pv_product_documents") {
        return {
          insert: () => ({
            select: () => ({ limit: async () => ({ data: [{ id: "pdoc-test" }], error: null }) }),
          }),
        };
      }
      if (table === "pv_product_document_versions") {
        return { insert: async () => ({ error: null }) };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    storageUploadMock.mockResolvedValue({ data: null, error: { message: "storage unavailable" } });
    storageRemoveMock.mockResolvedValue({ data: null, error: { message: "remove failed" } });
    rpcMock.mockResolvedValue({ data: null, error: { message: "cancel failed" } });

    await expect(
      productDocuments.uploadInitial({
        productId: "prod-1",
        title: "SmPC",
        category: "SMPC",
        file: new File(["pdf"], "smpc.pdf", { type: "application/pdf" }),
      }),
    ).rejects.toThrow("storage unavailable");
    expect(storageRemoveMock).toHaveBeenCalledOnce();
    expect(rpcMock).toHaveBeenCalledWith("cancel_product_document_upload", {
      p_document_id: "pdoc-test",
      p_version_id: "pdocv-test",
    });
  });

  it("does not clean a completed upload when audit logging fails", async () => {
    const { productDocuments } = await import("./product-documents");
    fromMock.mockImplementation((table: string) => {
      if (table === "pv_products") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { organization_id: "org-1" }, error: null }),
            }),
          }),
        };
      }
      if (table === "pv_product_documents") {
        return {
          insert: () => ({
            select: () => ({ limit: async () => ({ data: [{ id: "pdoc-test" }], error: null }) }),
          }),
        };
      }
      if (table === "pv_product_document_versions") {
        return { insert: async () => ({ error: null }) };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    storageUploadMock.mockResolvedValue({ data: { path: "stored" }, error: null });
    rpcMock.mockResolvedValue({ data: null, error: null });
    recordAuditMock.mockRejectedValue(new Error("audit unavailable"));

    await expect(
      productDocuments.uploadInitial({
        productId: "prod-1",
        title: "SmPC",
        category: "SMPC",
        file: new File(["pdf"], "smpc.pdf", { type: "application/pdf" }),
      }),
    ).resolves.toMatchObject({ id: "pdoc-test", currentVersionId: "pdocv-test" });
    expect(storageRemoveMock).not.toHaveBeenCalled();
  });

  it("rejects completion RPC failure and runs both cleanup operations", async () => {
    const { productDocuments } = await import("./product-documents");
    fromMock.mockImplementation((table: string) => {
      if (table === "pv_products") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { organization_id: "org-1" }, error: null }),
            }),
          }),
        };
      }
      if (table === "pv_product_documents") {
        return {
          insert: () => ({
            select: () => ({ limit: async () => ({ data: [{ id: "pdoc-test" }], error: null }) }),
          }),
        };
      }
      if (table === "pv_product_document_versions") {
        return { insert: async () => ({ error: null }) };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    storageUploadMock.mockResolvedValue({ data: { path: "stored" }, error: null });
    rpcMock
      .mockResolvedValueOnce({ data: null, error: { message: "completion failed" } })
      .mockResolvedValueOnce({ data: null, error: null });
    storageRemoveMock.mockResolvedValue({ data: null, error: null });

    await expect(
      productDocuments.uploadInitial({
        productId: "prod-1",
        title: "SmPC",
        category: "SMPC",
        file: new File(["pdf"], "smpc.pdf", { type: "application/pdf" }),
      }),
    ).rejects.toThrow("completion failed");
    expect(storageRemoveMock).toHaveBeenCalledOnce();
    expect(rpcMock).toHaveBeenCalledTimes(2);
  });

  it("preserves the old replacement when a new version storage upload fails", async () => {
    const { productDocuments } = await import("./product-documents");
    fromMock.mockImplementation((table: string) => {
      if (table === "pv_product_documents") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "doc-test",
                  organization_id: "org-1",
                  product_id: "prod-1",
                  current_version_id: "old-version",
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "pv_product_document_versions") {
        return { insert: async () => ({ error: null }) };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    storageUploadMock.mockResolvedValue({
      data: null,
      error: { message: "replacement upload failed" },
    });
    storageRemoveMock.mockResolvedValue({ data: null, error: null });
    rpcMock.mockResolvedValue({ data: null, error: null });

    await expect(
      productDocuments.replaceVersion({
        documentId: "doc-test",
        file: new File(["pdf"], "replacement.pdf", { type: "application/pdf" }),
      }),
    ).rejects.toThrow("replacement upload failed");
    expect(storageRemoveMock).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining("org-1/prod-1/doc-test/pdocv-test/")]),
    );
    expect(rpcMock).not.toHaveBeenCalledWith(
      "complete_product_document_version",
      expect.anything(),
    );
  });

  it("creates a signed URL from the stored database path, never the supplied path", async () => {
    const { productDocuments } = await import("./product-documents");
    fromMock.mockImplementation((table: string) => {
      if (table === "pv_product_document_versions") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "ver-test",
                  document_id: "doc-test",
                  organization_id: "org-1",
                  storage_path: "org-1/prod-1/doc-test/ver-test/a.pdf",
                  upload_status: "UPLOADED",
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "pv_product_documents") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: "doc-test", organization_id: "org-1", product_id: "prod-1" },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });
    storageSignedUrlMock.mockResolvedValue({
      data: { signedUrl: "https://signed.example/download" },
      error: null,
    });

    await expect(
      productDocuments.signedUrl({
        id: "ver-test",
        organizationId: "org-1",
        documentId: "doc-test",
        versionNumber: 1,
        originalFilename: "a.pdf",
        storagePath: "client-supplied/path.pdf",
        mimeType: "application/pdf",
        fileExtension: "pdf",
        fileSizeBytes: 10,
        uploadStatus: "UPLOADED",
        createdAt: "2026-01-01",
      }),
    ).resolves.toBe("https://signed.example/download");
    expect(storageSignedUrlMock).toHaveBeenCalledWith("org-1/prod-1/doc-test/ver-test/a.pdf", 300);
  });

  it("rejects signed download for a path that does not match the database document relationship", async () => {
    const { productDocuments } = await import("./product-documents");

    fromMock.mockImplementation((table: string) => {
      if (table === "pv_product_document_versions") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "ver-test",
                  document_id: "doc-test",
                  organization_id: "org-1",
                  storage_path: "org-2/prod-1/doc-test/ver-test/a.pdf",
                  upload_status: "UPLOADED",
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "pv_product_documents") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: "doc-test", organization_id: "org-1", product_id: "prod-1" },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await expect(
      productDocuments.signedUrl({
        id: "ver-test",
        organizationId: "org-1",
        documentId: "doc-test",
        versionNumber: 1,
        originalFilename: "a.pdf",
        storagePath: "client-supplied/path.pdf",
        mimeType: "application/pdf",
        fileExtension: "pdf",
        fileSizeBytes: 10,
        uploadStatus: "UPLOADED",
        createdAt: "2026-01-01",
      }),
    ).rejects.toThrow("document storage path is inconsistent");
    expect(storageSignedUrlMock).not.toHaveBeenCalled();
  });
});

describe("product document queue and path validation", () => {
  it("retries only failed files and never requeues successes", () => {
    const queue: UploadQueueItem[] = [
      {
        file: new File(["a"], "a.pdf", { type: "application/pdf" }),
        title: "A",
        category: "SMPC",
        status: "success",
      },
      {
        file: new File(["b"], "b.pdf", { type: "application/pdf" }),
        title: "B",
        category: "SMPC",
        status: "failed",
      },
      {
        file: new File(["c"], "c.pdf", { type: "application/pdf" }),
        title: "C",
        category: "OTHER",
        status: "queued",
      },
    ];
    expect(retryQueueIndexes(queue, true)).toEqual([1]);
    expect(retryQueueIndexes(queue, false)).toEqual([1, 2]);
  });

  it("accepts only the exact organisation/product/document/version path structure", () => {
    expect(
      isExpectedProductDocumentStoragePath(
        "org-1",
        "prod-1",
        "doc-1",
        "ver-1",
        "org-1/prod-1/doc-1/ver-1/abc.pdf",
      ),
    ).toBe(true);
    expect(
      isExpectedProductDocumentStoragePath(
        "org-1",
        "prod-1",
        "doc-1",
        "ver-1",
        "org-2/prod-1/doc-1/ver-1/abc.pdf",
      ),
    ).toBe(false);
    expect(
      isExpectedProductDocumentStoragePath(
        "org-1",
        "prod-1",
        "doc-1",
        "ver-1",
        "org-1/prod-1/doc-2/ver-1/abc.pdf",
      ),
    ).toBe(false);
  });

  it("contains the required RPC and lifecycle protections in the migration", () => {
    const migration = readFileSync(
      join(process.cwd(), "supabase/migrations/20261218000000_product_document_storage.sql"),
      "utf8",
    );
    expect(migration).toContain("auth.uid() is null");
    expect(migration).toContain("from storage.objects");
    expect(migration).toContain("Only an UPLOADING version can be cancelled");
    expect(migration).toContain("Only an UPLOADING version can be completed");
    expect(migration).toContain(
      "revoke update on public.pv_product_document_versions from authenticated",
    );
    expect(migration).toContain("trg_validate_product_document_version_lifecycle");
  });

  it("contains additive intelligence tables, vector retrieval and durable job protections", () => {
    const migration = readFileSync(
      join(process.cwd(), "supabase/migrations/20261218000100_product_document_intelligence.sql"),
      "utf8",
    );
    expect(migration).toContain("create extension if not exists vector");
    expect(migration).toContain("pv_product_document_jobs");
    expect(migration).toContain("pv_product_document_chunks");
    expect(migration).toContain("embedding vector(1536)");
    expect(migration).toContain("claim_next_product_document_job");
    expect(migration).toContain("enqueue_product_document_processing");
    expect(migration).toContain("search_product_document_chunks");
  });
});

describe("product document file validation", () => {
  it("accepts supported PDF and Office/image formats", () => {
    expect(
      validateProductDocumentFile(new File(["pdf"], "report.pdf", { type: "application/pdf" })),
    ).toBeNull();
    expect(
      validateProductDocumentFile(
        new File(["docx"], "smpc.docx", {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        }),
      ),
    ).toBeNull();
    expect(
      validateProductDocumentFile(
        new File(["xlsx"], "register.xlsx", {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      ),
    ).toBeNull();
    expect(
      validateProductDocumentFile(new File(["png"], "label.png", { type: "image/png" })),
    ).toBeNull();
  });

  it("rejects empty, oversized, MIME-mismatched and unsupported-extension files", () => {
    expect(
      validateProductDocumentFile(new File([], "empty.pdf", { type: "application/pdf" })),
    ).toBe("The selected file is empty.");
    expect(
      validateProductDocumentFile(
        new File([new Uint8Array(MAX_PRODUCT_DOCUMENT_BYTES + 1)], "large.pdf", {
          type: "application/pdf",
        }),
      ),
    ).toBe("Files must be 25 MB or smaller.");
    expect(
      validateProductDocumentFile(new File(["txt"], "notes.txt", { type: "text/plain" })),
    ).toBe("Unsupported file type.");
    expect(
      validateProductDocumentFile(new File(["pdf"], "report.exe", { type: "application/pdf" })),
    ).toBe("Unsupported file extension.");
  });

  it("uses the fixed initial category set", () => {
    expect(PRODUCT_DOCUMENT_CATEGORIES.map((category) => category.value)).toEqual([
      "SMPC",
      "NAFDAC_REGISTRATION_CERTIFICATE",
      "PATIENT_INFORMATION_LEAFLET",
      "PREVIOUS_PSUR",
      "RISK_MANAGEMENT_PLAN",
      "OTHER",
    ]);
  });
});
