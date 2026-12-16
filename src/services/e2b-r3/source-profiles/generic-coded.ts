import type { SourceProfile } from "./types";
import { genericVerbatimProfile } from "./generic-verbatim";

/** Codes come only from the uploaded document or a confirmed code list. */
export const genericCodedProfile: SourceProfile = {
  ...genericVerbatimProfile,
  id: "generic-coded",
  name: "Generic line list (local reaction codes)",
  reactionEncoding: "CODED",
  reactionDelimiter: { separators: [",", ";", "|", "/"] },
  reactionCodebook: {
    sourceId: "generic-coded",
    field: "reaction",
    version: "AWAITING-SOURCE-CODEBOOK",
    entries: {},
  },
};
