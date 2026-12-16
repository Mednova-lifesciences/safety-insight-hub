import type { SourceProfile } from "./types";
import { ondoAefiProfile } from "./ondo-aefi";

/** The Ondo AEFI layout when its reaction field contains written terms.
 * It retains the source's established column and reporter-designation
 * mappings. Only reaction decoding changes: words go to MedDRA lookup
 * directly, while the numeric-code form remains fail-closed. */
export const ondoAefiVerbatimProfile: SourceProfile = {
  ...ondoAefiProfile,
  id: "ondo-aefi-verbatim",
  name: "Ondo AEFI line list (reactions written as text)",
  reactionEncoding: "VERBATIM",
  reactionCodebook: {
    sourceId: "ondo-aefi-verbatim",
    field: "reaction",
    version: "N/A-VERBATIM-SOURCE",
    entries: {},
  },
};
