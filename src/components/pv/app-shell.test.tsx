import { describe, expect, it } from "vitest";
import { NAV } from "./app-shell";
import { ROLE_PERMISSIONS, type Role } from "@/lib/auth";

/**
 * The sidebar has hidden the Processing pages from the wrong people twice,
 * in opposite directions:
 *
 *  1. `hiddenForRoles: ["PV_MANAGER", "PV_COORDINATOR"]` — the two roles
 *     that hold linelist.process / e2b.generate / psur.review. The pages
 *     were reachable only by typing the URL.
 *  2. Then `hiddenForRoles: ["ADMIN"]`, copied from the case-handling
 *     groups without checking who actually runs processing. Every
 *     line-list job in the live database had been uploaded by an admin.
 *
 * Note what is NOT asserted here: "every entitled role can see every item".
 * Operations and Oversight deliberately hide the administrator roles from
 * items whose permissions they do not hold anyway — an administrator has a
 * different workspace, and that is a product decision, not a bug. The
 * invariant below is the weaker, genuinely universal one that both
 * mistakes broke.
 */

const ROLES = Object.keys(ROLE_PERMISSIONS) as Role[];

const navItems = NAV.flatMap((group) =>
  group.items.map((item) => ({ group: group.label, ...item })),
);

type VisibilityShape = {
  label: string;
  permission?: (typeof navItems)[number]["permission"];
  hiddenForRoles?: Role[] | undefined;
};

function canSee(role: Role, item: VisibilityShape): boolean {
  const permitted = !item.permission || ROLE_PERMISSIONS[role].includes(item.permission);
  return permitted && !item.hiddenForRoles?.includes(role);
}

function entitledRoles(permission: string | undefined): Role[] {
  if (!permission) return ROLES;
  return ROLES.filter((r) => (ROLE_PERMISSIONS[r] as string[]).includes(permission));
}

describe("no page is left unreachable from the sidebar", () => {
  it.each(navItems)("$group → $label is visible to at least one role", (item) => {
    // A page hidden from every role that may open it is dead: live route,
    // live permission, no way in but a typed URL. That is exactly what
    // happened to all three Processing pages.
    const reachable = ROLES.filter((r) => canSee(r, item));
    expect(reachable.length, `${item.label} is in the nav but no role can see it`).toBeGreaterThan(
      0,
    );
  });

  it("every permissioned item is held by at least one role", () => {
    for (const item of navItems.filter((i) => i.permission)) {
      expect(
        entitledRoles(item.permission).length,
        `${item.label} requires ${item.permission}, which no role grants`,
      ).toBeGreaterThan(0);
    }
  });

  it("a role without the permission never sees the item", () => {
    for (const item of navItems.filter((i) => i.permission)) {
      for (const role of ROLES) {
        if (!(ROLE_PERMISSIONS[role] as string[]).includes(item.permission!)) {
          expect(canSee(role, item), `${item.label} leaked to ${role}`).toBe(false);
        }
      }
    }
  });
});

describe("the Processing pages", () => {
  const processing = NAV.find((g) => g.label === "Processing");

  it("still carries every workflow", () => {
    expect(processing).toBeDefined();
    expect(processing!.items.map((i) => i.to).sort()).toEqual([
      "/e2b",
      "/line-list",
      "/psur",
      "/screening",
    ]);
  });

  const STAFF: Role[] = ["PV_MANAGER", "PV_COORDINATOR", "FIELD_ASSOCIATE"];

  it("is not in the staff sidebar (the owner's decision, 4 Nov 2026)", () => {
    // The Processing pages are the NAFDAC assessors' workspace. The PV
    // Manager and Coordinator keep the permissions (the PSUR calendar and
    // the backend use them) but not the sidebar entries.
    for (const item of processing!.items) {
      for (const role of STAFF) {
        expect(canSee(role, item), `${item.label} shown to ${role}`).toBe(false);
      }
    }
  });

  it("is visible to every assessor role that can actually open the routes", () => {
    for (const item of processing!.items) {
      for (const role of entitledRoles(item.permission).filter((r) => !STAFF.includes(r))) {
        expect(canSee(role, item), `${item.label} hidden from ${role}`).toBe(true);
      }
    }
  });

  it("reaches each assessor role for the step that role actually performs", () => {
    // The single ADMIN role this replaced held every processing permission,
    // so the old version of this test could assert that every Processing
    // item was visible to it. That is deliberately no longer true: the
    // three roles that replaced it each do one step and hold one subset.
    // Pinning who sees what is the point — an evaluator reaching the
    // officer's screening queue would be the bug.
    const seen = (role: Role) =>
      processing!.items
        .filter((i) => canSee(role, i))
        .map((i) => i.to)
        .sort();

    // The officer screens and runs the processing tools, but the scientific
    // review is not their step. The other two review, and keep the tools.
    expect(seen("REVIEW_OFFICER")).toEqual(["/e2b", "/line-list", "/screening"]);
    expect(seen("EVALUATOR")).toEqual(["/e2b", "/line-list", "/psur"]);
    expect(seen("PEER_REVIEWER")).toEqual(["/e2b", "/line-list", "/psur"]);
  });
});

describe("the PV Manager sidebar", () => {
  it("provides the Manager and Coordinator access to central literature monitoring", () => {
    const item = navItems.find(i => i.to === "/literature")!;
    expect(canSee("PV_MANAGER", item)).toBe(true);
    expect(canSee("PV_COORDINATOR", item)).toBe(true);
  });
  it.each(["/icsr/new", "/intake", "/whatsapp-intake"])(
    "hides %s from the Manager without hiding it from Coordinators",
    (path) => {
      const item = navItems.find((i) => i.to === path);
      expect(item).toBeDefined();
      expect(canSee("PV_MANAGER", item!)).toBe(false);
      expect(canSee("PV_COORDINATOR", item!)).toBe(true);
    },
  );
});

describe("the Field Associate sidebar", () => {
  it("shows Branches but hides Quality control", () => {
    const branches = navItems.find((item) => item.to === "/branches");
    const qualityControl = navItems.find((item) => item.to === "/quality-control");

    expect(branches).toBeDefined();
    expect(canSee("FIELD_ASSOCIATE", branches!)).toBe(true);
    expect(qualityControl).toBeDefined();
    expect(canSee("FIELD_ASSOCIATE", qualityControl!)).toBe(false);
  });
});
