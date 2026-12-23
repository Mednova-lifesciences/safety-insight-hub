import { useQuery } from "@tanstack/react-query";
import { documentFieldReview } from "@/services/api/document-field-review";
import { ProductDocumentsButton } from "./product-documents-dialog";

export function DraftDocumentReviewNotice({
  productId,
  productName,
}: {
  productId: string;
  productName: string;
}) {
  const query = useQuery({
    queryKey: ["document-field-proposals", productId],
    queryFn: () => documentFieldReview.list(productId),
    refetchInterval: 4000,
  });
  const pending = (query.data ?? []).filter(
    (proposal) => proposal.target.domain === "draft" && proposal.review_status === "PENDING",
  );
  const pendingStrength = pending.some(
    (proposal) => proposal.target_key === "draft.strengthsAndForms",
  );
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3 text-sm">
      <div className="space-y-1">
        <p className="font-medium">Document approvals</p>
        {query.isError ? (
          <p role="alert">Document decisions could not be checked. Open the review to try again.</p>
        ) : query.isPending ? (
          <p className="text-muted-foreground">Checking document decisions...</p>
        ) : (
          <p>
            {pending.length ? `${pending.length} draft proposal(s) await review. ` : ""}Refresh data
            from records also loads approved document fields.
          </p>
        )}
        {pendingStrength ? (
          <p className="text-amber-700">
            The proposed Strengths and dosage forms replacement still needs manager approval.
            Refresh cannot load it yet.
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Review and approve a replacement here, then refresh the draft. Saved author edits are
          preserved.
        </p>
      </div>
      <ProductDocumentsButton
        product={{ id: productId, name: productName }}
        label="Review document fields"
        reviewDomain="draft"
      />
    </div>
  );
}
