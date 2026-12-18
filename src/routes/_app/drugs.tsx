import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Copy, Pencil, Pill, Plus, Search, Upload } from "lucide-react";
import { products as productsApi, type CatalogDrug } from "@/services/api/products";
import { parseTabularFile } from "@/services/api/tabular-parse";
import { demoProducts } from "@/services/demo/dataset";
import { usePvQuery } from "@/lib/data-source";
import { useCurrentUser, usePermission } from "@/lib/auth";
import { PageHeader, Paged, QueryBoundary, Section, StatusPill } from "@/components/pv/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useQueryClient } from "@tanstack/react-query";
import {
  emptyProductSearchProfile,
  productSearchProfiles,
  type ProductIdentifier,
  type ProductSearchProfile,
} from "@/services/api/product-search-profile";

import { profileForCatalogSave } from "@/services/api/product-profile-save";
import registry from "@/shared/document-field-registry.json";
import { ProductDocumentsButton } from "@/components/pv/product-documents-dialog";

export const Route = createFileRoute("/_app/drugs")({
  head: () => ({
    meta: [
      { title: "Drug Catalog — MedNova PV Assist" },
      {
        name: "description",
        content:
          "The organization's own catalog of medicines and vaccines, used to name suspect products consistently across cases.",
      },
      { property: "og:title", content: "Drug Catalog — MedNova PV Assist" },
      {
        property: "og:description",
        content: "A shared product catalog so every case names the same medicine the same way.",
      },
    ],
  }),
  component: DrugsPage,
});

type DrugForm = {
  doseUnit: string;
  packSize: string;
  dosageForm: string;
  manufacturer: string;
  nafdacRegistrationNumber: string;
  approvalDate: string;
  expiryDate: string;

  name: string;
  activeIngredient: string;
  strength: string;
  route: string;
  holder: string;
  ownBrand: boolean;
};

const EMPTY_FORM: DrugForm = {
  doseUnit: "",
  packSize: "",
  dosageForm: "",
  manufacturer: "",
  nafdacRegistrationNumber: "",
  approvalDate: "",
  expiryDate: "",

  name: "",
  activeIngredient: "",
  strength: "",
  route: "",
  holder: "",
  ownBrand: false,
};

function formFrom(d: CatalogDrug): DrugForm {
  return {
    name: d.name,
    doseUnit: d.doseUnit ?? "",
    packSize: d.packSize ?? "",
    dosageForm: d.dosageForm ?? "",
    manufacturer: d.manufacturer ?? "",
    nafdacRegistrationNumber: d.nafdacRegistrationNumber ?? "",
    approvalDate: d.approvalDate ?? "",
    expiryDate: d.expiryDate ?? "",

    activeIngredient: d.activeIngredient ?? "",
    strength: d.strength ?? "",
    route: d.route ?? "",
    holder: d.holder ?? "",
    ownBrand: !!d.ownBrand,
  };
}

/** Adds a drug, or edits one when `drug` is given. */
function DrugFormDialog({ drug, onSaved }: { drug?: CatalogDrug; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<DrugForm>(EMPTY_FORM);
  const [profile, setProfile] = useState<ProductSearchProfile>(emptyProductSearchProfile(drug?.id ?? ""));
  const [identifiers, setIdentifiers] = useState<ProductIdentifier[]>([]);

  async function save() {
    if (!form.name.trim()) {
      toast.error("Drug name is required.");
      return;
    }
    setSaving(true);
    const input = {
      name: form.name.trim(),
      activeIngredient: form.activeIngredient.trim() || undefined,
      strength: form.strength.trim() || undefined,
      route: form.route.trim() || undefined,
      doseUnit: form.doseUnit.trim() || undefined,
      packSize: form.packSize.trim() || undefined,
      dosageForm: form.dosageForm.trim() || undefined,
      manufacturer: form.manufacturer.trim() || undefined,
      nafdacRegistrationNumber: form.nafdacRegistrationNumber.trim() || undefined,
      approvalDate: form.approvalDate.trim() || undefined,
      expiryDate: form.expiryDate.trim() || undefined,
      holder: form.holder.trim() || undefined,
      ownBrand: form.ownBrand || undefined,
    };
    try {
      let savedDrug: CatalogDrug;
      if (drug) {
        savedDrug = await productsApi.update(drug.id, input);
      } else {
        savedDrug = await productsApi.create(input);
      }
      const profileToSave = profileForCatalogSave(profile, savedDrug.id, input, drug);
      await productSearchProfiles.save(profileToSave);
      if (savedDrug.id) {
        for (const identifier of identifiers) {
          await productSearchProfiles.upsertIdentifier({ ...identifier, productId: savedDrug.id, value: identifier.value.trim() });
        }
      }
      toast.success(drug ? `${input.name} and its search profile updated.` : `${input.name} and its search profile added to the catalog.`);
      setOpen(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save that drug.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={async (v) => {
        setOpen(v);
        if (v) {
          setForm(drug ? formFrom(drug) : EMPTY_FORM);
          if (drug) {
            try {
              const [loadedProfile, loadedIdentifiers] = await Promise.all([
                productSearchProfiles.get(drug.id),
                productSearchProfiles.listIdentifiers(drug.id),
              ]);
              setProfile({
                ...loadedProfile,
                registeredName: loadedProfile.registeredName || drug.name,
                activeIngredients: loadedProfile.activeIngredients.length ? loadedProfile.activeIngredients : (drug.activeIngredient ? [drug.activeIngredient] : []),
                strength: loadedProfile.strength || drug.strength || "",
                route: loadedProfile.route || drug.route || "",
                marketingAuthorizationHolder: loadedProfile.marketingAuthorizationHolder || drug.holder || "",
              });
              setIdentifiers(loadedIdentifiers);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not load the product search profile.");
            }
          } else {
            setProfile(emptyProductSearchProfile(""));
            setIdentifiers([]);
          }
        }
      }}
    >
      <DialogTrigger asChild>
        {drug ? (
          <Button size="sm" variant="ghost" aria-label={`Edit ${drug.name}`}>
            <Pencil className="size-3.5" /> Edit
          </Button>
        ) : (
          <Button size="sm">
            <Plus className="size-4" /> Add drug
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{drug ? `Edit ${drug.name}` : "Add a drug to the catalog"}</DialogTitle>
          <DialogDescription>
            Field associates will be able to search for and select this drug when reporting an ICSR.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="drugName">Drug name</Label>
            <Input
              id="drugName"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              autoFocus
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="drugIngredient">Active ingredient</Label>
              <Input
                id="drugIngredient"
                value={form.activeIngredient}
                onChange={(e) => setForm((f) => ({ ...f, activeIngredient: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="drugStrength">Strength</Label>
              <Input
                id="drugStrength"
                value={form.strength}
                onChange={(e) => setForm((f) => ({ ...f, strength: e.target.value }))}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="drugRoute">Route</Label>
            <Input
              id="drugRoute"
              value={form.route}
              onChange={(e) => setForm((f) => ({ ...f, route: e.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="drugHolder">Marketing authorisation holder</Label>
            <Input
              id="drugHolder"
              placeholder="The company that holds the NAFDAC registration"
              value={form.holder}
              onChange={(e) => setForm((f) => ({ ...f, holder: e.target.value }))}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="catalog-doseUnit">Dose unit</Label><Input id="catalog-doseUnit" value={form.doseUnit} onChange={(event) => setForm((current) => ({ ...current, doseUnit: event.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="catalog-packSize">Pack size</Label><Input id="catalog-packSize" value={form.packSize} onChange={(event) => setForm((current) => ({ ...current, packSize: event.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="catalog-dosageForm">Catalogue dosage form</Label><Input id="catalog-dosageForm" value={form.dosageForm} onChange={(event) => setForm((current) => ({ ...current, dosageForm: event.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="catalog-manufacturer">Catalogue manufacturer</Label><Input id="catalog-manufacturer" value={form.manufacturer} onChange={(event) => setForm((current) => ({ ...current, manufacturer: event.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="catalog-nafdacRegistrationNumber">NAFDAC registration number</Label><Input id="catalog-nafdacRegistrationNumber" value={form.nafdacRegistrationNumber} onChange={(event) => setForm((current) => ({ ...current, nafdacRegistrationNumber: event.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="catalog-approvalDate">Nigerian approval date</Label><Input id="catalog-approvalDate" type="date" value={form.approvalDate} onChange={(event) => setForm((current) => ({ ...current, approvalDate: event.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="catalog-expiryDate">Registration expiry date</Label><Input id="catalog-expiryDate" type="date" value={form.expiryDate} onChange={(event) => setForm((current) => ({ ...current, expiryDate: event.target.value }))} /></div>
          </div>
          <div className="rounded-md border border-border p-3 space-y-3">
            <p className="label-caps">Product Search Profile</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="profileType">Product type</Label>
                <select
                  id="profileType"
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={profile.productType}
                  onChange={(e) => setProfile((p) => ({ ...p, productType: e.target.value === "MEDICAL_DEVICE" ? "MEDICAL_DEVICE" : "PHARMACEUTICAL" }))}
                >
                  <option value="PHARMACEUTICAL">Pharmaceutical</option>
                  <option value="MEDICAL_DEVICE">Medical device</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profileGenericName">Generic / INN</Label>
                <Input
                  id="profileGenericName"
                  value={profile.inn || profile.genericName}
                  onChange={(e) => setProfile((p) => ({ ...p, inn: e.target.value, genericName: e.target.value }))}
                />
              </div>
            </div>
            {profile.productType === "PHARMACEUTICAL" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="profileCombinationIngredients">Combination ingredients (comma separated)</Label>
                  <Input id="profileCombinationIngredients" value={profile.combinationIngredients.join(", ")} onChange={(e) => setProfile((p) => ({ ...p, combinationIngredients: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profileSaltForms">Salt forms (comma separated)</Label>
                  <Input id="profileSaltForms" value={profile.saltForms.join(", ")} onChange={(e) => setProfile((p) => ({ ...p, saltForms: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) }))} />
                </div>
              </div>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="profileManufacturer">Manufacturer / legal manufacturer</Label>
                <Input
                  id="profileManufacturer"
                  value={profile.manufacturer}
                  onChange={(e) => setProfile((p) => ({ ...p, manufacturer: e.target.value, legalManufacturer: p.productType === "MEDICAL_DEVICE" ? e.target.value : p.legalManufacturer }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profileRegJurisdiction">Regulatory jurisdiction</Label>
                <Input
                  id="profileRegJurisdiction"
                  value={profile.regulatoryJurisdiction}
                  onChange={(e) => setProfile((p) => ({ ...p, regulatoryJurisdiction: e.target.value }))}
                  placeholder="Nigeria, United States, European Union…"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="profileAliases">Verified and known names (comma separated)</Label>
              <Input
                id="profileAliases"
                value={[...profile.brandNames, ...profile.synonyms].join(", ")}
                onChange={(e) => setProfile((p) => ({ ...p, brandNames: e.target.value.split(",").map((v) => v.trim()).filter(Boolean), synonyms: [] }))}
                placeholder="Alternative brand names, salt forms, synonyms"
              />
            </div>
            {profile.productType === "MEDICAL_DEVICE" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="profileDeviceName">Registered / commercial device name</Label>
                  <Input id="profileDeviceName" value={profile.deviceName} onChange={(e) => setProfile((p) => ({ ...p, deviceName: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profileDeviceFamily">Device family / category</Label>
                  <Input id="profileDeviceFamily" value={profile.deviceFamily} onChange={(e) => setProfile((p) => ({ ...p, deviceFamily: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profileDeviceCategory">Product category</Label>
                  <Input id="profileDeviceCategory" value={profile.deviceCategory} onChange={(e) => setProfile((p) => ({ ...p, deviceCategory: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profileDeviceClass">Device classification</Label>
                  <Input id="profileDeviceClass" value={profile.deviceClassification} onChange={(e) => setProfile((p) => ({ ...p, deviceClassification: e.target.value }))} placeholder="Class I, IIa, IIb, III or local equivalent" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profileModels">Model numbers (comma separated)</Label>
                  <Input id="profileModels" value={profile.modelNumbers.join(", ")} onChange={(e) => setProfile((p) => ({ ...p, modelNumbers: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profileCatalogues">Catalogue / reference numbers (comma separated)</Label>
                  <Input id="profileCatalogues" value={profile.catalogueNumbers.join(", ")} onChange={(e) => setProfile((p) => ({ ...p, catalogueNumbers: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profileUdi">UDI-DI / Basic UDI-DI (comma separated)</Label>
                  <Input id="profileUdi" value={[...profile.udidi, ...profile.basicUdiDi].join(", ")} onChange={(e) => setProfile((p) => ({ ...p, udidi: e.target.value.split(",").map((v) => v.trim()).filter(Boolean), basicUdiDi: [] }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profileProductCodes">Product codes / GMDN / EMDN (comma separated)</Label>
                  <Input id="profileProductCodes" value={[...profile.productCodes, ...profile.gmdnCodes, ...profile.emdnCodes].join(", ")} onChange={(e) => setProfile((p) => ({ ...p, productCodes: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) }))} />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="profileDeviceDescription">Device description and variants</Label>
                  <Textarea id="profileDeviceDescription" rows={3} value={profile.deviceDescription} onChange={(e) => setProfile((p) => ({ ...p, deviceDescription: e.target.value }))} />
                </div>
              </div>
            ) : null}
            <details className="space-y-3">
              <summary className="cursor-pointer text-sm font-medium">Additional product / search fields</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {registry.filter((field) => field.domain === "profile" && !["productType", "inn", "genericName", "combinationIngredients", "saltForms", "manufacturer"].includes(field.path[0]!)).map((field) => {
                  const key = field.path[0] as keyof ProductSearchProfile;
                  const value = profile[key];
                  return <div key={key} className="space-y-1.5"><Label htmlFor={`profile-detail-${key}`}>{field.label}{field.valueType === "array" ? " (comma separated)" : ""}</Label><Input id={`profile-detail-${key}`} value={Array.isArray(value) ? value.join(", ") : value} onChange={(event) => setProfile((current) => ({ ...current, [key]: field.valueType === "array" ? event.target.value.split(",").map((item) => item.trim()).filter(Boolean) : event.target.value }))} /></div>;
                })}
              </div>
            </details>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Maintained identifiers</Label>
                <Button size="sm" variant="ghost" onClick={() => setIdentifiers((items) => [...items, { id: "", productId: drug?.id ?? "", identifierType: "OTHER", value: "", verificationStatus: "SUGGESTED", active: true }])}>Add identifier</Button>
              </div>
              {identifiers.filter((identifier) => identifier.active).map((identifier, index) => (
                <div key={identifier.id || index} className="grid gap-2 sm:grid-cols-[10rem_1fr_9rem_auto]">
                  <Input value={identifier.identifierType} onChange={(e) => setIdentifiers((items) => items.map((item, i) => i === index ? { ...item, identifierType: e.target.value } : item))} placeholder="Identifier type" />
                  <Input value={identifier.value} onChange={(e) => setIdentifiers((items) => items.map((item, i) => i === index ? { ...item, value: e.target.value } : item))} placeholder="Identifier value" />
                  <Button size="sm" variant={identifier.verificationStatus === "VERIFIED" ? "default" : "outline"} onClick={() => setIdentifiers((items) => items.map((item, i) => i === index ? { ...item, verificationStatus: item.verificationStatus === "VERIFIED" ? "SUGGESTED" : item.verificationStatus === "SUGGESTED" ? "REJECTED" : "VERIFIED" } : item))}>{identifier.verificationStatus}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setIdentifiers((items) => items.map((item, i) => i === index ? { ...item, active: false, verificationStatus: "REJECTED" } : item))}>Remove</Button>
                </div>
              ))}
            </div>
          </div>

          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              id="drugOwnBrand"
              checked={form.ownBrand}
              onCheckedChange={(v) => setForm((f) => ({ ...f, ownBrand: v === true }))}
            />
            <span>
              Own brand — we hold the registration
              <span className="block text-xs text-muted-foreground">
                Reports about other holders&apos; products are flagged to be forwarded to them.
              </span>
            </span>
          </label>
        </div>
        <DialogFooter>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : drug ? "Save changes" : "Add drug"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Recognises a handful of likely header spellings per drug field — this
 *  catalog only has five columns, so a small fixed lookup beats pulling in
 *  the AEFI-form-aware keyword mapper built for line-list processing. */
const COLUMN_ALIASES: Record<string, keyof CatalogDrug> = {
  name: "name",
  drugname: "name",
  drug: "name",
  product: "name",
  productname: "name",
  activeingredient: "activeIngredient",
  ingredient: "activeIngredient",
  strength: "strength",
  dose: "doseUnit",
  doseunit: "doseUnit",
  route: "route",
  routeofadministration: "route",
  holder: "holder",
  mah: "holder",
  marketingauthorisationholder: "holder",
  marketingauthorizationholder: "holder",
  ownbrand: "ownBrand",
};

const YES = new Set(["yes", "y", "true", "1", "own", "own brand"]);

function mapCsvRow(headers: string[], row: string[]): Partial<CatalogDrug> {
  const out: Partial<CatalogDrug> = {};
  headers.forEach((header, i) => {
    const key = COLUMN_ALIASES[header.toLowerCase().replace(/[^a-z0-9]/g, "")];
    const value = row[i]?.trim();
    if (!key || !value) return;
    if (key === "ownBrand") out.ownBrand = YES.has(value.toLowerCase());
    else if (key !== "psur" && key !== "psurScheduleSource") out[key] = value;
  });
  return out;
}

function UploadCsvDialog({ onImported }: { onImported: () => void }) {
  const [open, setOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<{ filename: string; rows: Partial<CatalogDrug>[] } | null>(
    null,
  );

  async function handleFile(file: File) {
    try {
      const parsed = await parseTabularFile(file);
      const rows = parsed.rows
        .map((row) => mapCsvRow(parsed.headers, row))
        .filter((r): r is { name: string } & Partial<CatalogDrug> => !!r.name?.trim());
      if (rows.length === 0) {
        toast.error("No rows with a recognisable drug name column were found.");
        return;
      }
      setPreview({ filename: file.name, rows });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read that file.");
    }
  }

  async function confirmImport() {
    if (!preview) return;
    setImporting(true);
    try {
      const { created, skipped } = await productsApi.bulkCreate(
        preview.rows.map((r) => ({ name: r.name!, ...r })),
        preview.filename,
      );
      toast.success(
        `Imported ${created} drug(s)${skipped ? `, skipped ${skipped} duplicate(s)` : ""}.`,
      );
      setPreview(null);
      setOpen(false);
      onImported();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) setPreview(null);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Upload className="size-4" /> Upload CSV
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Bulk-upload drugs</DialogTitle>
          <DialogDescription>
            CSV or spreadsheet with columns for name, active ingredient, strength, route, holder
            (marketing authorisation holder) and own brand (yes/no). Duplicates (matched by name)
            are skipped automatically.
          </DialogDescription>
        </DialogHeader>
        {preview ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {preview.rows.length} row(s) recognised from <strong>{preview.filename}</strong>.
              Review before confirming.
            </p>
            <div className="max-h-64 overflow-y-auto rounded-md border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Active ingredient</TableHead>
                    <TableHead>Strength</TableHead>
                    <TableHead>Route</TableHead>
                    <TableHead>Holder</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.rows.slice(0, 50).map((r, i) => (
                    <TableRow key={i}>
                      <TableCell>{r.name}</TableCell>
                      <TableCell>{r.activeIngredient ?? "—"}</TableCell>
                      <TableCell>{r.strength ?? "—"}</TableCell>
                      <TableCell>{r.route ?? "—"}</TableCell>
                      <TableCell>{r.ownBrand ? "Own brand" : (r.holder ?? "—")}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setPreview(null)} disabled={importing}>
                Choose a different file
              </Button>
              <Button onClick={confirmImport} disabled={importing}>
                {importing ? "Importing…" : `Import ${preview.rows.length} drug(s)`}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-md border border-dashed border-border px-6 py-10 text-center hover:bg-muted/50">
            <Upload className="size-5 text-muted-foreground" />
            <span className="text-sm font-medium">Choose a CSV or spreadsheet file</span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) handleFile(f);
              }}
            />
          </label>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DrugsPage() {
  const user = useCurrentUser();
  const canManage = usePermission("catalog.manage");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");

  const query = usePvQuery(
    ["products"],
    () => productsApi.list(),
    () => demoProducts,
  );
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["products"] });

  const fieldAssociateLink =
    typeof window !== "undefined" && user?.organizationSlug
      ? `${window.location.origin}/r/${user.organizationSlug}`
      : "";

  return (
    <>
      <PageHeader
        title="Drug Catalog"
        description="The drugs field associates can choose from when reporting an ICSR."
        actions={
          canManage ? (
            <>
              <UploadCsvDialog onImported={refresh} />
              <DrugFormDialog onSaved={refresh} />
            </>
          ) : undefined
        }
      />
      <div className="space-y-4 p-6">
        {canManage && fieldAssociateLink ? (
          <Section
            title="Field associate link"
            description="Share this with field associates — no account needed on their end."
          >
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded-md border border-border bg-muted px-3 py-2 text-sm">
                {fieldAssociateLink}
              </code>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  navigator.clipboard.writeText(fieldAssociateLink);
                  toast.success("Link copied.");
                }}
              >
                <Copy className="size-4" /> Copy
              </Button>
            </div>
          </Section>
        ) : null}

        <QueryBoundary query={query} loadingLabel="Loading drug catalog">
          {(drugs) => (
            <DrugTable
              drugs={drugs}
              search={search}
              setSearch={setSearch}
              canManage={canManage}
              onSaved={refresh}
            />
          )}
        </QueryBoundary>
      </div>
    </>
  );
}

function DrugTable({
  drugs,
  search,
  setSearch,
  canManage,
  onSaved,
}: {
  drugs: CatalogDrug[];
  search: string;
  setSearch: (v: string) => void;
  canManage: boolean;
  onSaved: () => void;
}) {
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return drugs;
    return drugs.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.activeIngredient?.toLowerCase().includes(q) ||
        d.holder?.toLowerCase().includes(q),
    );
  }, [drugs, search]);

  return (
    <Section
      title={`${drugs.length} drug${drugs.length === 1 ? "" : "s"} in catalog`}
      actions={
        <div className="relative">
          <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search drugs…"
            className="w-56 pl-8"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      }
    >
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-border px-6 py-10 text-center">
          <Pill className="size-5 text-muted-foreground" />
          <p className="text-sm font-medium">
            {drugs.length === 0 ? "No drugs in the catalog yet" : "No drugs match your search"}
          </p>
        </div>
      ) : (
        <Paged items={filtered}>
          {(pageDrugs) => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Active ingredient</TableHead>
                  <TableHead>Strength</TableHead>
                  <TableHead>Route</TableHead>
                  <TableHead>Holder</TableHead>
                  <TableHead className="w-48">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageDrugs.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="font-medium">{d.name}</TableCell>
                    <TableCell>{d.activeIngredient ?? "—"}</TableCell>
                    <TableCell>{d.strength ?? "—"}</TableCell>
                    <TableCell>
                      {d.route ? <StatusPill tone="neutral">{d.route}</StatusPill> : "—"}
                    </TableCell>
                    <TableCell>
                      {d.ownBrand ? (
                        <StatusPill tone="info">
                          Own brand{d.holder ? ` · ${d.holder}` : ""}
                        </StatusPill>
                      ) : d.holder ? (
                        d.holder
                      ) : (
                        <span className="text-muted-foreground">Not recorded</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <ProductDocumentsButton product={d} />
                        {canManage ? <DrugFormDialog drug={d} onSaved={onSaved} /> : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Paged>
      )}
    </Section>
  );
}
