const { chromium } = require("playwright");
const { signIn } = require("./lib.cjs");
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  try {
    for (const role of ["officer", "evaluator", "peer"]) {
      const page = await browser.newPage();
      page.setDefaultNavigationTimeout(90000);
      try {
        await signIn(page, role);
        await page
          .getByRole("link", { name: /screening|dashboard|assessment|periodic safety/i })
          .first()
          .waitFor({ timeout: 90000 });
        const routes = await page
          .locator('a[href^="/"]')
          .evaluateAll((links) => [...new Set(links.map((link) => link.pathname))]);
        if (!routes.length) throw Error("No navigation links after sign-in");
        for (const route of routes.filter((route) => !route.includes("sign-out"))) {
          await page.goto(new URL(route, process.env.BASE_URL).href, {
            waitUntil: "domcontentloaded",
          });
          const heading = page.getByRole("heading").first();
          await heading.waitFor({ timeout: 30000 });
          if (/sign-in|\/auth$/.test(new URL(page.url()).pathname))
            throw Error("Redirected to sign-in");
          console.log(role, route, await heading.innerText());
        }
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
