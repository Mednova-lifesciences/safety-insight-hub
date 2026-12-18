import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FolderOpen, LoaderCircle, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type { CatalogDrug } from "@/services/api/products";
import {
  PRODUCT_DOCUMENT_CATEGORIES,
  productDocuments,
  validateProductDocumentFile,
  retryQueueIndexes,
  type ProductDocument,
  type ProductDocumentCategory,
  type UploadQueueItem,
} from "@/services/api/product-documents";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ProductDocumentsButton({ product }: { product: CatalogDrug }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [replaceDocumentId, setReplaceDocumentId] = useState<string | null>(null);
  const [replaceFile, setReplaceFile] = useState<File | null>(null);
  const [replaceUploading, setReplaceUploading] = useState(false);
  const [editedValues, setEditedValues] = useState<Record<string, string>>({});
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});

  const query = useQuery({
    queryKey: ["product-documents", product.id],
    queryFn: () => productDocuments.list(product.id),
    enabled: open,
  });
  const processingQuery = useQuery({
    queryKey: ["product-document-processing", product.id],
    queryFn: () => productDocuments.processingStatus(product.id),
    enabled: open,
  });
  const reviewQuery = useQuery({
    queryKey: ["product-document-review", product.id],
    queryFn: () => productDocuments.reviewFields(product.id),
    enabled: open,
  });

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["product-documents", product.id] });
    void queryClient.invalidateQueries({ queryKey: ["product-document-processing", product.id] });
  }

  function addFiles(files: FileList | null) {
    if (!files) return;
    const next = Array.from(files).map((file) => ({
      file,
      title: file.name.replace(/\.[^.]+$/, ""),
      category: "SMPC" as ProductDocumentCategory,
      status: "queued" as const,
    }));
    setQueue((items) => [...items, ...next]);
  }

  function updateQueue(index: number, patch: Partial<UploadQueueItem>) {
    setQueue((items) =>
      items.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    );
  }

  async function uploadQueue(retryFailedOnly = false) {
    const retryIndexes = retryQueueIndexes(queue, retryFailedOnly);

    if (retryIndexes.length === 0) return;
    setUploading(true);

    for (const index of retryIndexes) {
      const item = queue[index];
      if (!item) continue;

      const validationError = validateProductDocumentFile(item.file);
      if (validationError) {
        updateQueue(index, { status: "failed", error: validationError });
        continue;
      }
      if (!item.title.trim()) {
        updateQueue(index, { status: "failed", error: "Document title is required." });
        continue;
      }

      updateQueue(index, { status: "uploading" });
      try {
        await productDocuments.uploadInitial({
          productId: product.id,
          title: item.title.trim(),
          category: item.category,
          file: item.file,
        });
        updateQueue(index, { status: "success" });
      } catch (error) {
        updateQueue(index, {
          status: "failed",
          error: error instanceof Error ? error.message : "Upload failed.",
        });
      }
    }

    setUploading(false);
    invalidate();
  }

  async function replaceVersion() {
    if (!replaceDocumentId || !replaceFile) return;
    const validationError = validateProductDocumentFile(replaceFile);
    if (validationError) {
      toast.error(validationError);
      return;
    }

    setReplaceUploading(true);
    try {
      await productDocuments.replaceVersion({ documentId: replaceDocumentId, file: replaceFile });
      toast.success("New document version uploaded.");
      setReplaceDocumentId(null);
      setReplaceFile(null);
      invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The replacement upload failed.");
    } finally {
      setReplaceUploading(false);
    }
  }

  async function downloadVersion(version: ProductDocument["versions"][number]) {
    try {
      const url = await productDocuments.signedUrl(version);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "The download link could not be created.",
      );
    }
  }

  async function reviewField(
    extractionId: string,
    fieldKey: string,
    action: "APPROVED" | "REJECTED" | "EDITED",
  ) {
    const key = `${extractionId}:${fieldKey}`;
    try {
      const approvedValue =
        action === "EDITED"
          ? (editedValues[key] ?? "")
          : action === "APPROVED"
            ? reviewQuery.data?.find(
                (field) => field.extractionId === extractionId && field.fieldKey === fieldKey,
              )?.proposedValue
            : undefined;
      const reason = reviewReasons[key]?.trim();
      await productDocuments.reviewField({
        extractionId,
        fieldKey,
        action,
        ...(approvedValue !== undefined ? { approvedValue } : {}),
        ...(reason ? { reason } : {}),
      });
      toast.success(`Extracted field ${action.toLowerCase()}.`);
      void queryClient.invalidateQueries({ queryKey: ["product-document-review", product.id] });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "The review action could not be recorded.",
      );
    }
  }

  const documents = query.data ?? [];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          <FolderOpen className="size-3.5" /> Documents
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Product documents — {product.name}</DialogTitle>
          <DialogDescription>
            Upload and retain supporting files for this catalogue product.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
          <div className="space-y-3 rounded-md border border-border p-3">
            <div className="flex items-center justify-between">
              <p className="label-caps">Upload files</p>
              <Label htmlFor={`document-files-${product.id}`} className="cursor-pointer">
                <Button size="sm" variant="outline" asChild>
                  <span>
                    <Plus className="size-3.5" /> Select files
                  </span>
                </Button>
              </Label>
              <input
                id={`document-files-${product.id}`}
                className="sr-only"
                type="file"
                multiple
                accept={ACCEPT}
                onChange={(event) => {
                  addFiles(event.target.files);
                  event.target.value = "";
                }}
              />
            </div>

            {queue.length === 0 ? (
              <p className="text-sm text-muted-foreground">No files selected.</p>
            ) : (
              <div className="space-y-2">
                {queue.map((item, index) => (
                  <div
                    key={`${item.file.name}-${index}`}
                    className="space-y-2 rounded-md border border-border p-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{item.file.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatFileSize(item.file.size)}
                        </p>
                      </div>
                      {item.status === "queued" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setQueue((items) => items.filter((_, i) => i !== index))}
                        >
                          Remove
                        </Button>
                      ) : null}
                    </div>
                    <div className="space-y-1">
                      <Label>Document title</Label>
                      <Input
                        value={item.title}
                        disabled={item.status === "uploading" || item.status === "success"}
                        onChange={(event) => updateQueue(index, { title: event.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Category</Label>
                      <Select
                        value={item.category}
                        onValueChange={(value) =>
                          updateQueue(index, { category: value as ProductDocumentCategory })
                        }
                        disabled={item.status === "uploading" || item.status === "success"}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PRODUCT_DOCUMENT_CATEGORIES.map((category) => (
                            <SelectItem key={category.value} value={category.value}>
                              {category.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {item.status === "failed" ? (
                      <p className="text-xs text-destructive">{item.error ?? "Upload failed."}</p>
                    ) : item.status === "success" ? (
                      <p className="text-xs text-success">Uploaded</p>
                    ) : item.status === "uploading" ? (
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        <LoaderCircle className="size-3 animate-spin" /> Uploading
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {queue.some((item) => item.status === "failed") ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={uploading}
                  onClick={() => void uploadQueue(true)}
                >
                  <RefreshCw className="size-3.5" /> Retry failed
                </Button>
              ) : null}
              <Button
                size="sm"
                disabled={uploading || !queue.some((item) => item.status !== "success")}
                onClick={() => void uploadQueue(false)}
              >
                {uploading ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <Plus className="size-3.5" />
                )}
                {uploading ? "Uploading" : "Upload"}
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            {query.isPending ? (
              <p className="text-sm text-muted-foreground">Loading documents…</p>
            ) : query.isError ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                Product document storage is unavailable or not configured. The catalogue remains
                usable.
              </div>
            ) : documents.length === 0 ? (
              <p className="text-sm text-muted-foreground">No documents uploaded yet.</p>
            ) : (
              documents.map((document) => {
                const current = document.versions.find(
                  (version) => version.id === document.currentVersionId,
                );
                const processing = processingQuery.data?.find(
                  (status) => status.documentId === document.id,
                );
                return (
                  <div key={document.id} className="rounded-md border border-border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">{document.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {PRODUCT_DOCUMENT_CATEGORIES.find(
                            (category) => category.value === document.category,
                          )?.label ?? document.category}
                        </p>
                        {current ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Version {current.versionNumber} · {current.originalFilename} ·{" "}
                            {formatFileSize(current.fileSizeBytes)}
                          </p>
                        ) : null}
                        {processing ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Processing: {processing.extractionStatus ?? processing.jobStatus}
                            {processing.errorMessage ? ` — ${processing.errorMessage}` : ""}
                          </p>
                        ) : null}
                      </div>
                      {current ? (
                        <div className="flex gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void downloadVersion(current)}
                          >
                            <Download className="size-3.5" /> Download
                          </Button>
                        </div>
                      ) : null}
                    </div>

                    <div className="mt-3">
                      <Label htmlFor={`replace-${document.id}`} className="sr-only">
                        Replacement file
                      </Label>
                      <input
                        id={`replace-${document.id}`}
                        className="sr-only"
                        type="file"
                        accept={ACCEPT}
                        onChange={(event) => {
                          setReplaceDocumentId(document.id);
                          setReplaceFile(event.target.files?.[0] ?? null);
                          event.target.value = "";
                        }}
                      />
                      <Label htmlFor={`replace-${document.id}`}>
                        <Button size="sm" variant="ghost" asChild>
                          <span>
                            <Plus className="size-3.5" /> Upload new version
                          </span>
                        </Button>
                      </Label>
                    </div>

                    {replaceDocumentId === document.id && replaceFile ? (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-border p-2">
                        <p className="min-w-0 truncate text-sm">{replaceFile.name}</p>
                        <div className="flex gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setReplaceDocumentId(null);
                              setReplaceFile(null);
                            }}
                          >
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            disabled={replaceUploading}
                            onClick={() => void replaceVersion()}
                          >
                            {replaceUploading ? (
                              <LoaderCircle className="size-3.5 animate-spin" />
                            ) : null}
                            {replaceUploading ? "Uploading" : "Replace"}
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    {document.versions.length > 0 ? (
                      <details className="mt-3">
                        <summary className="cursor-pointer text-sm font-medium">
                          Version history ({document.versions.length})
                        </summary>
                        <div className="mt-2 space-y-2">
                          {document.versions.map((version) => (
                            <div
                              key={version.id}
                              className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5"
                            >
                              <div className="min-w-0">
                                <p className="text-sm">
                                  Version {version.versionNumber} · {version.originalFilename}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  {formatFileSize(version.fileSizeBytes)} ·{" "}
                                  {version.createdAt.slice(0, 16).replace("T", " ")} ·{" "}
                                  {version.uploadedBy ?? "Unknown"}
                                </p>
                              </div>
                              {version.uploadStatus === "UPLOADED" ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void downloadVersion(version)}
                                >
                                  <Download className="size-3.5" /> Download
                                </Button>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </details>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {reviewQuery.data && reviewQuery.data.length > 0 ? (
          <div className="space-y-2 rounded-md border border-border p-3">
            <p className="label-caps">Extracted field review</p>
            {reviewQuery.data.map((field) => {
              const key = `${field.extractionId}:${field.fieldKey}`;
              const proposed =
                typeof field.proposedValue === "string"
                  ? field.proposedValue
                  : JSON.stringify(field.proposedValue);
              return (
                <div key={key} className="grid gap-2 rounded-md border border-border p-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium">{field.fieldKey}</p>
                      <p className="text-xs text-muted-foreground">
                        Proposed: {proposed}
                        {typeof field.confidence === "number"
                          ? ` · confidence ${Math.round(field.confidence * 100)}%`
                          : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Document version: {field.documentVersionId}
                      </p>
                    </div>
                    <span className="text-xs text-muted-foreground">{field.reviewStatus}</span>
                  </div>
                  <Textarea
                    value={editedValues[key] ?? proposed}
                    onChange={(event) =>
                      setEditedValues((values) => ({ ...values, [key]: event.target.value }))
                    }
                    aria-label={`Edit extracted value for ${field.fieldKey}`}
                  />
                  <Input
                    value={reviewReasons[key] ?? ""}
                    onChange={(event) =>
                      setReviewReasons((values) => ({ ...values, [key]: event.target.value }))
                    }
                    placeholder="Review reason"
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        void reviewField(field.extractionId, field.fieldKey, "APPROVED")
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void reviewField(field.extractionId, field.fieldKey, "EDITED")}
                    >
                      Edit and approve
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void reviewField(field.extractionId, field.fieldKey, "REJECTED")
                      }
                    >
                      Reject
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
