const A = require("./sygen-audit-lib.cjs");
(async () => {
  const state = await A.setup(process.argv.includes("--provision"));
  const browser = await A.launch();
  try {
    for (const role of ["manager", "coordinator", "field"]) {
      const page = await A.step(`${role}: actual sign-in and Sygen membership`, () =>
        A.login(browser, state, role),
      );
      if (!page) continue;
      const links = await page
        .locator('aside a[href^="/"],nav a[href^="/"]')
        .evaluateAll((links) => [...new Set(links.map((a) => a.pathname))]);
      console.log(role, "navigation", JSON.stringify(links));
      const routes = [
        ...new Set([
          ...links,
          "/drugs",
          "/registrations",
          "/branches",
          "/psur-calendar",
          "/psur-drafts",
          "/cases",
          "/icsr/new",
          "/literature",
          "/signals",
          "/quality-control",
          "/reports",
          "/settings",
          "/audit",
        ]),
      ];
      const inventory = [];
      for (const route of routes) {
        await A.step(`${role}: ${route} loads`, async () => {
          await A.open(page, route);
          inventory.push({
            route,
            heading: await page.getByRole("heading").first().innerText(),
            buttons: await page.getByRole("button").allInnerTexts(),
          });
        });
      }
      A.fs.writeFileSync(
        A.path.join(A.OUT, `inventory-${role}.json`),
        JSON.stringify(inventory, null, 2),
      );
      await page.context().close();
    }
    A.report(state, "navigation");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
