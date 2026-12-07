import { expect, test, type Locator, type Page } from "@playwright/test";

async function swipe(page: Page, target: Locator, dx: number) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2 - (dx > 0 ? 80 : -80);
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 14; i++) {
    await page.mouse.move(x + (dx * i) / 14, y);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
}

const summary = (page: Page) => page.getByTestId("preset-summary").last();

const card = (page: Page, name: string) => page.locator(`[data-testid=menu-item][data-name="${name}"] [data-testid=menu-card]`);

/** Tapping a menu selects it and opens its input sheet. */
async function openMenu(page: Page, name: string) {
  await card(page, name).click();
  await expect(page.getByTestId("log-sheet")).toBeVisible();
}

const closeSheet = (page: Page) => page.getByTestId("sheet-scrim").last().click({ position: { x: 20, y: 20 } });

const MENUS = [
  { id: "m1", name: "ベンチプレス", category: "chest", weight: 60, reps: 10, sets: 3 },
  { id: "m2", name: "スクワット", category: "legs", weight: 80, reps: 8, sets: 3 },
  { id: "m3", name: "デッドリフト", category: "back", weight: 100, reps: 5, sets: 3 },
  { id: "m4", name: "ランニング", category: "cardio", weight: 0, reps: 30, sets: 1, rest: 0 },
];

/** Menus start empty; most tests begin from a few saved ones. */
async function seedMenus(page: Page) {
  await page.evaluate((exercises) => localStorage.setItem("rep-timer", JSON.stringify({ state: { exercises }, version: 2 })), MENUS);
  await page.reload();
  await expect(page.getByTestId("menu-item")).toHaveCount(4);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("timer-panel")).toBeVisible();
});

test("shows a full-screen skeleton, then menus and timers on the first screen", async ({ page }) => {
  await page.route("**/api/me", async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await page.reload();
  await expect(page.getByTestId("skeleton")).toBeVisible();
  await expect(page.getByTestId("timer-panel")).toBeVisible();
  await expect(page.getByTestId("skeleton")).toBeHidden();

  // Both choices are above the fold without scrolling.
  const viewport = page.viewportSize()!;
  for (const el of [page.getByTestId("preset-chip").first(), page.getByTestId("start-button"), page.getByTestId("menu-add")]) {
    const box = (await el.boundingBox())!;
    expect(box.y + box.height).toBeLessThan(viewport.height);
  }
  await expect(page.getByTestId("preset-chip")).toHaveCount(5);
});

test("real people's quotes are not labelled as fiction", async ({ page }) => {
  // The last quote in the list, and the first parody.
  await page.addInitScript(() => {
    Math.random = () => 0.999;
  });
  await page.reload();
  await expect(page.getByTestId("quote-name")).toHaveText("— 横川尚隆 —");
  await expect(page.getByTestId("quote-text")).toHaveText("「絶対仕事辞めてください」");
  await expect(page.getByTestId("quote-note")).toHaveText("※迷言");
  await page.addInitScript(() => {
    Math.random = () => 0;
  });
  await page.reload();
  await expect(page.getByTestId("quote-note")).toHaveText("※フィクション・名言パロディ");
});

test("a random quote sits at the top; tapping shows another", async ({ page }) => {
  const quote = page.getByTestId("quote-card");
  await expect(quote).toBeVisible();
  await expect(quote).toContainText("本日の筋トレ偉人の名言");
  await expect(page.getByTestId("quote-note")).toHaveText(/^※.+/);
  await expect(page.getByTestId("quote-text")).toHaveText(/^「.+」$/);
  await expect(page.getByTestId("quote-name")).toHaveText(/^— .+ —$/);
  // No category label (失敗・脚トレ…) on the card.
  await expect(quote.getByTestId("quote-category")).toHaveCount(0);
  await expect(quote).not.toContainText("失敗");

  // Above the timer, right under the header.
  const q = (await quote.boundingBox())!;
  const t = (await page.getByTestId("timer-panel").boundingBox())!;
  expect(q.y + q.height).toBeLessThanOrEqual(t.y);

  const seen = new Set<string>();
  for (let i = 0; i < 4; i++) {
    const id = (await quote.getAttribute("data-quote-id"))!;
    seen.add(id);
    await quote.click();
    await expect(quote).not.toHaveAttribute("data-quote-id", id);
  }
  expect(seen.size).toBeGreaterThan(1);

  // Random per open: across a few reloads more than one quote shows up.
  const opened = new Set<string>();
  for (let i = 0; i < 6 && opened.size < 2; i++) {
    await page.reload();
    opened.add((await quote.getAttribute("data-quote-id"))!);
  }
  expect(opened.size).toBe(2);
});

test("menus start empty and only appear after adding them with +", async ({ page }) => {
  await expect(page.getByTestId("menu-item")).toHaveCount(0);
  await expect(page.getByTestId("menu-list")).toBeAttached();
  await expect(page.getByTestId("share-today")).toHaveAttribute("data-empty", "true");
  await page.reload();
  await expect(page.getByTestId("menu-item")).toHaveCount(0);

  await page.getByTestId("menu-add").click();
  const sheet = page.getByTestId("library-sheet");
  await sheet.locator("[data-testid=lib-tab][data-cat=chest]").click();
  await sheet.locator('[data-testid=lib-item][data-name="ベンチプレス"]').click();
  // Picking alone does not add anything yet.
  await expect(page.getByTestId("menu-item")).toHaveCount(0);
  await sheet.getByTestId("lib-submit").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId("menu-item")).toHaveCount(1);
  await expect(card(page, "ベンチプレス")).toContainText("60kg × 10 × 3");
});

test("tap selects a menu and opens its input; the timer shows the menu bar only for cardio", async ({ page }) => {
  await seedMenus(page);
  // Nothing selected: no placeholder bar.
  await expect(page.getByTestId("selected-menu")).toHaveCount(0);
  await expect(page.getByTestId("timer-panel")).not.toContainText("メニュー未選択");

  await openMenu(page, "ベンチプレス");
  await expect(page.getByTestId("log-sheet")).toContainText("ベンチプレス");
  await closeSheet(page);
  await expect(card(page, "ベンチプレス")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("selected-menu")).toHaveCount(0);

  await openMenu(page, "ランニング");
  await expect(page.getByTestId("log-sheet").getByTestId("cardio-fields")).toBeVisible();
  await closeSheet(page);
  await expect(card(page, "ベンチプレス")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("selected-menu")).toBeVisible();
  await expect(page.getByTestId("selected-menu")).toContainText("ランニング");
  await expect(page.getByTestId("selected-menu")).toContainText("30分");

  await page.getByTestId("selected-menu").getByLabel("選択解除").click();
  await expect(page.getByTestId("selected-menu")).toHaveCount(0);
});

test("a right swipe no longer opens anything; only a tap does", async ({ page }) => {
  await seedMenus(page);
  await swipe(page, card(page, "スクワット"), 220);
  await page.waitForTimeout(400);
  await expect(page.getByTestId("log-sheet")).toHaveCount(0);
  await expect(page.getByTestId("menu-item")).toHaveCount(4);
  await expect(card(page, "スクワット")).toHaveAttribute("aria-pressed", "false");
});

test("typed numbers stay fully visible: inputs grow with the digits and the sheet clears the keyboard", async ({ page }) => {
  await seedMenus(page);
  await openMenu(page, "スクワット");
  const sheet = page.getByTestId("log-sheet");
  const weight = sheet.getByRole("textbox", { name: "1セット目の重量" });
  const reps = sheet.getByRole("textbox", { name: "1セット目の回数" });
  await weight.fill("497.5");
  await reps.fill("999");
  for (const input of [weight, reps]) {
    const { scroll, client } = await input.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(scroll).toBeLessThanOrEqual(client);
    // Not overlapped by the neighbouring controls either.
    const box = (await input.boundingBox())!;
    const row = (await sheet.getByTestId("set-row").first().boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(row.x);
    expect(box.x + box.width).toBeLessThanOrEqual(row.x + row.width);
  }

  // Simulate an on-screen keyboard covering the bottom 300px (iOS keeps the layout viewport).
  await page.evaluate(() => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, "height", { configurable: true, get: () => window.innerHeight - 300 });
    vv.dispatchEvent(new Event("resize"));
  });
  await expect(sheet).toHaveAttribute("data-keyboard", "300");
  const third = sheet.getByRole("textbox", { name: "3セット目の重量" });
  await third.focus();
  await page.waitForTimeout(700);
  const box = (await third.boundingBox())!;
  const visibleBottom = page.viewportSize()!.height - 300;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(visibleBottom);
});

const LIB_COUNTS: Record<string, number> = { shoulder: 6, chest: 7, back: 6, arms: 6, legs: 7, abs: 6, cardio: 7 };

test("+ opens a library with at least 5 picks for every body part", async ({ page }) => {
  await seedMenus(page);
  await page.getByTestId("menu-add").click();
  const sheet = page.getByTestId("library-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId("lib-tab")).toHaveText([/肩/, /胸/, /背中/, /腕/, /脚/, /腹筋/, /有酸素/, /その他/]);
  for (const [cat, n] of Object.entries(LIB_COUNTS)) {
    await sheet.locator(`[data-testid=lib-tab][data-cat=${cat}]`).click();
    await expect(sheet.locator(`[data-testid=lib-tab][data-cat=${cat}]`)).toHaveAttribute("aria-selected", "true");
    await expect(sheet.getByTestId("lib-item")).toHaveCount(n);
    expect(n).toBeGreaterThanOrEqual(5);
  }
  // Menus already in the list are marked and cannot be added twice.
  await sheet.locator("[data-testid=lib-tab][data-cat=chest]").click();
  await expect(sheet.locator('[data-testid=lib-item][data-name="ベンチプレス"]')).toBeDisabled();
});

test("pick several library exercises across body parts and add them at once", async ({ page }) => {
  await page.getByTestId("menu-add").click();
  const sheet = page.getByTestId("library-sheet");
  await sheet.locator("[data-testid=lib-tab][data-cat=shoulder]").click();
  await sheet.locator('[data-testid=lib-item][data-name="サイドレイズ"]').click();
  await sheet.locator('[data-testid=lib-item][data-name="ショルダープレス"]').click();
  await sheet.locator("[data-testid=lib-tab][data-cat=abs]").click();
  await sheet.locator('[data-testid=lib-item][data-name="プランク"]').click();
  await expect(sheet.locator("[data-testid=lib-tab][data-cat=shoulder]")).toContainText("2");
  await expect(sheet.getByTestId("lib-submit")).toHaveText("3件をメニューに追加");
  await sheet.getByTestId("lib-submit").click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId("menu-item")).toHaveCount(3);
  await expect(page.locator('[data-testid=menu-item][data-name="サイドレイズ"]')).toHaveAttribute("data-cat", "shoulder");
  await expect(page.locator('[data-testid=menu-item][data-name="プランク"]')).toHaveAttribute("data-cat", "abs");
  await expect(card(page, "サイドレイズ")).toContainText("6kg × 15 × 3");
});

test("add your own exercise to a body part; it stays in that part's list", async ({ page }) => {
  await page.getByTestId("menu-add").click();
  const sheet = page.getByTestId("library-sheet");
  await sheet.locator("[data-testid=lib-tab][data-cat=arms]").click();
  await expect(sheet.getByTestId("lib-list")).toHaveCount(1);
  await sheet.getByLabel("腕の種目名").fill("リストカール");
  await sheet.getByTestId("lib-custom-add").click();
  const custom = sheet.locator('[data-testid=lib-item][data-name="リストカール"]');
  await expect(custom).toHaveAttribute("aria-pressed", "true");
  await sheet.locator("[data-testid=lib-tab][data-cat=other]").click();
  await expect(sheet.getByTestId("lib-list")).toHaveCount(1);
  await sheet.getByLabel("その他の種目名").fill("タイヤフリップ");
  await sheet.getByLabel("その他の種目名").press("Enter");
  await sheet.getByTestId("lib-submit").click();
  await expect(page.locator('[data-testid=menu-item][data-name="リストカール"]')).toHaveAttribute("data-cat", "arms");
  await expect(page.locator('[data-testid=menu-item][data-name="タイヤフリップ"]')).toHaveAttribute("data-cat", "other");

  // The custom pick is remembered under 腕 next time, and can be removed from the list.
  await page.getByTestId("menu-add").click();
  await sheet.locator("[data-testid=lib-tab][data-cat=arms]").click();
  await expect(custom).toBeDisabled();
  await expect(sheet.getByTestId("lib-item")).toHaveCount(7);
  await sheet.getByLabel("リストカールを候補から削除").click();
  await expect(sheet.getByTestId("lib-item")).toHaveCount(6);
});

test("menus are color-coded by body part", async ({ page }) => {
  await seedMenus(page);
  const expected: Record<string, [string, string]> = {
    ベンチプレス: ["胸", "rgb(255, 55, 95)"],
    スクワット: ["脚", "rgb(48, 209, 88)"],
    デッドリフト: ["背中", "rgb(10, 132, 255)"],
    ランニング: ["有酸素", "rgb(0, 199, 190)"],
  };
  for (const [name, [label, color]] of Object.entries(expected)) {
    await expect(card(page, name).getByTestId("category-badge")).toHaveText(label);
    await expect(card(page, name).locator("span").first()).toHaveCSS("background-color", color);
  }
  // Changing the body part in the editor recolors the menu.
  await openMenu(page, "デッドリフト");
  await page.getByTestId("log-edit").click();
  const editor = page.getByTestId("menu-editor");
  await expect(editor.getByTestId("category-option")).toHaveCount(8);
  // The sheet keeps one height whatever the type: cardio has fewer fields, but nothing jumps.
  const height = Math.round((await editor.boundingBox())!.height);
  await editor.locator("[data-testid=category-option][data-cat=cardio]").click();
  await expect(editor.getByTestId("cardio-fields")).toBeVisible();
  expect(Math.round((await editor.boundingBox())!.height)).toBe(height);
  await editor.locator("[data-testid=category-option][data-cat=legs]").click();
  expect(Math.round((await editor.boundingBox())!.height)).toBe(height);
  await editor.getByTestId("menu-save").click();
  await expect(editor).toBeHidden();
  await expect(card(page, "デッドリフト").getByTestId("category-badge")).toHaveText("脚");
  await expect(card(page, "デッドリフト").locator("span").first()).toHaveCSS("background-color", "rgb(48, 209, 88)");
});

test("weights can be shown and entered in lbs", async ({ page }) => {
  await seedMenus(page);
  await page.getByTestId("account-button").click();
  await page.getByTestId("unit-lb").click();
  await expect(page.getByTestId("unit-lb")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("sheet-scrim").click({ position: { x: 20, y: 20 } });
  await expect(page.getByTestId("account-sheet")).toBeHidden();
  await expect(card(page, "ベンチプレス")).toContainText("132.5lbs × 10 × 3");

  await openMenu(page, "ベンチプレス");
  const sheet = page.getByTestId("log-sheet");
  await expect(sheet.getByTestId("set-row")).toHaveCount(3);
  await expect(sheet.getByTestId("set-row").first()).toContainText("lbs");
  await expect(sheet.getByRole("textbox", { name: "1セット目の重量" })).toHaveValue("132.5");
  for (const n of [1, 2, 3]) await sheet.getByRole("textbox", { name: `${n}セット目の重量` }).fill("137.5");
  await sheet.getByTestId("log-save").click();
  await expect(sheet.getByTestId("log-row")).toContainText("137.5lbs × 10 × 3");
  await page.getByTestId("sheet-scrim").click({ position: { x: 20, y: 20 } });
  await expect(sheet).toBeHidden();

  // Stored in kg underneath: switching back shows the converted value.
  await page.getByTestId("account-button").click();
  await page.getByTestId("unit-kg").click();
  await page.getByTestId("sheet-scrim").click({ position: { x: 20, y: 20 } });
  await expect(card(page, "ベンチプレス")).toContainText("62.37kg × 10 × 3");
  await page.reload();
  await expect(card(page, "ベンチプレス")).toContainText("62.37kg");
});

async function logToday(page: Page, name: string) {
  await openMenu(page, name);
  await page.getByTestId("log-save").click();
  await expect(page.getByTestId("log-sheet").getByTestId("log-row").first()).toBeVisible();
  await page.getByTestId("sheet-scrim").click({ position: { x: 20, y: 20 } });
  await expect(page.getByTestId("log-sheet")).toBeHidden();
}

test("calendar shows history by day with a monthly summary", async ({ page }) => {
  await seedMenus(page);
  await logToday(page, "ベンチプレス");
  await logToday(page, "ランニング");
  await page.getByTestId("calendar-button").click();
  const cal = page.getByTestId("calendar");
  await expect(cal).toBeVisible();
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const today = cal.locator(`[data-testid=cal-day][data-date="${todayKey}"]`);
  await expect(today).toHaveAttribute("data-count", "2");
  await expect(today).toHaveAttribute("aria-pressed", "true");
  await expect(cal.getByTestId("day-entry")).toHaveCount(2);
  await expect(cal.getByTestId("day-detail")).toContainText("ベンチプレス");
  await expect(cal.getByTestId("day-detail")).toContainText("60kg × 10 × 3");
  await expect(cal.getByTestId("day-detail")).toContainText("30分");

  await expect(cal.getByTestId("sum-days")).toHaveText("1");
  await expect(cal.getByTestId("sum-sets")).toHaveText("3");
  await expect(cal.getByTestId("sum-volume")).toHaveText("1.8t");
  await expect(cal.getByTestId("sum-cardio")).toHaveText("30分");
  await expect(cal.getByTestId("sum-categories")).toContainText("胸");
  await expect(cal.getByTestId("sum-categories")).toContainText("有酸素");

  // Other months: buttons and flicks both move; an empty month summarizes to zero.
  const month = (await cal.getByTestId("cal-month").last().innerText()).trim();
  await cal.getByTestId("cal-prev").click();
  await expect(cal.getByTestId("cal-month").last()).not.toHaveText(month);
  await expect(cal.getByTestId("sum-days")).toHaveText("0");
  await page.waitForTimeout(400);
  await swipe(page, cal.getByTestId("cal-grid").last(), -200);
  await expect(cal.getByTestId("cal-month").last()).toHaveText(month);
  await expect(cal.getByTestId("sum-days")).toHaveText("1");

  // Tapping another day shows that day.
  await page.waitForTimeout(400);
  await cal.locator("[data-testid=cal-day][data-count='0']").first().click();
  await expect(cal.getByTestId("day-entry")).toHaveCount(0);
  await expect(cal.getByTestId("share-day")).toBeDisabled();

  await cal.getByTestId("cal-close").click();
  await expect(cal).toBeHidden();
});

test("share today's training and the monthly summary", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __shared: string[]; __copied: string[] };
    w.__shared = [];
    w.__copied = [];
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (d: { text: string }) => void w.__shared.push(d.text),
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (t: string) => void w.__copied.push(t) },
    });
  });
  await page.reload();
  await seedMenus(page);
  // Nothing recorded yet: the button still responds and says why there is nothing to share.
  await expect(page.getByTestId("share-today")).toBeEnabled();
  await page.getByTestId("share-today").click();
  await expect(page.getByTestId("toast")).toContainText("今日の記録はまだありません");
  // Done in the opposite order of the list: the share still reads in list order.
  await logToday(page, "ランニング");
  await logToday(page, "ベンチプレス");

  // Straight from the menu screen.
  await expect(page.getByTestId("today-count")).toHaveText("2");
  await page.getByTestId("share-today").click();
  await page.getByTestId("calendar-button").click();
  await page.getByTestId("share-day").click();
  await page.getByTestId("share-month").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __shared: string[] }).__shared.length)).toBe(3);
  const shared = await page.evaluate(() => (window as unknown as { __shared: string[] }).__shared);
  expect(shared[0]).toContain("のトレーニング");
  expect(shared[0]).toContain("・ベンチプレス 胸 60kg × 10 × 3\n・ランニング 有酸素 30分");
  expect(shared[0]).toContain("合計 3セット / 1.8t / 有酸素 30分");
  expect(shared[1]).toBe(shared[0]);
  expect(shared[2]).toMatch(/\d{4}年\d{1,2}月のトレーニング/);
  expect(shared[2]).toContain("トレーニング日数 1日");
  expect(shared[2]).toContain("総ボリューム 1.8t");

  // Without the OS share sheet it falls back to the clipboard.
  await page.evaluate(() => Object.defineProperty(navigator, "share", { configurable: true, value: undefined }));
  await page.getByTestId("share-day").click();
  await expect(page.getByTestId("toast")).toContainText("コピー");
  const copied = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
  expect(copied[0]).toContain("ベンチプレス");
});

test("today's share still works where the share sheet and clipboard are blocked", async ({ page }) => {
  // An in-app browser: share is refused, the Clipboard API throws and execCommand copy fails.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async () => {
        throw new DOMException("blocked", "NotAllowedError");
      },
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new DOMException("blocked", "NotAllowedError");
        },
      },
    });
    document.execCommand = () => false;
  });
  await page.reload();
  await seedMenus(page);
  await logToday(page, "ベンチプレス");
  await page.getByTestId("share-today").click();

  // The text is shown so it can be copied by hand, instead of a dead end.
  const sheet = page.getByTestId("share-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId("share-text")).toHaveValue(/のトレーニング/);
  await expect(sheet.getByTestId("share-text")).toHaveValue(/ベンチプレス 胸 60kg × 10 × 3/);
  await sheet.getByTestId("share-copy").click();
  await expect(page.getByTestId("toast")).toContainText("長押し");
});

test("a cardio menu drives the timer with its work / rest minutes and sets", async ({ page }) => {
  await seedMenus(page);
  // Set 1 min work, 0 min rest, 2 sets on the menu by typing.
  await openMenu(page, "ランニング");
  await expect(card(page, "ランニング")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("log-edit").click();
  const editor = page.getByTestId("menu-editor");
  await expect(editor.getByTestId("cardio-fields")).toBeVisible();
  await editor.getByRole("textbox", { name: "運動", exact: true }).fill("100");
  await editor.getByRole("textbox", { name: "休憩", exact: true }).fill("0");
  await editor.getByRole("textbox", { name: "セット", exact: true }).fill("2");
  await editor.getByTestId("menu-save").click();
  await expect(editor).toBeHidden();
  await expect(card(page, "ランニング")).toContainText("1分 × 2");

  // Selected, it links the timer: summary in minutes, chips unselected.
  await expect(card(page, "ランニング")).toHaveAttribute("aria-pressed", "true");
  await expect(summary(page)).toHaveAttribute("data-linked", "cardio");
  await expect(summary(page)).toContainText("WORK 分");
  await expect(summary(page)).toContainText("×2");
  await expect(summary(page)).toContainText("TOTAL 2:00");
  await expect(page.getByTestId("selected-menu")).toContainText("1分 × 2");

  await page.getByTestId("start-button").click();
  const overlay = page.getByTestId("timer-overlay");
  await expect(overlay).toContainText("1分 / 休憩0分 × 2");
  await expect(page.getByTestId("timer-phase")).toHaveText("READY");
  await page.getByTestId("timer-skip").click();
  await expect(page.getByTestId("timer-phase")).toHaveText("WORK");
  await expect(page.getByTestId("timer-round")).toHaveText("1 / 2");
  await expect(page.getByTestId("timer-clock")).toHaveText(/^(1:00|59|58)$/);
  // Rest 0: straight into the next work round.
  await page.getByTestId("timer-skip").click();
  await expect(page.getByTestId("timer-phase")).toHaveText("WORK");
  await expect(page.getByTestId("timer-round")).toHaveText("2 / 2");
  await page.getByTestId("timer-skip").click();

  // Running the timer is the record: nothing to fill in, and no second record.
  const done = page.getByTestId("timer-done");
  await expect(done.getByTestId("cardio-recorded")).toContainText("1分 × 2");
  await expect(done.getByTestId("record-save")).toHaveCount(0);
  await expect(done.getByTestId("set-rows")).toHaveCount(0);
  await page.getByTestId("done-close").click();
  await expect(overlay).toBeHidden();

  // With rest > 0 there is a REST phase between rounds.
  await openMenu(page, "ランニング");
  const sheet = page.getByTestId("log-sheet");
  await expect(sheet.getByTestId("log-row")).toHaveCount(1);
  await expect(sheet.getByTestId("log-row")).toContainText("1分 × 2");
  await sheet.getByRole("textbox", { name: "休憩", exact: true }).fill("100");
  // A record without the timer is still possible, but only on purpose.
  await expect(sheet.getByTestId("log-save")).toHaveText("タイマーを使わずに記録");
  await sheet.getByTestId("log-save").click();
  await expect(sheet.getByTestId("log-row").first()).toContainText("1分 × 2（休憩1分）");
  await page.getByTestId("sheet-scrim").click({ position: { x: 20, y: 20 } });
  await expect(summary(page)).toContainText("TOTAL 3:00");
  await page.getByTestId("start-button").click();
  await page.getByTestId("timer-skip").click();
  await page.getByTestId("timer-skip").click();
  await expect(page.getByTestId("timer-phase")).toHaveText("REST");
  await page.getByTestId("timer-close").click();
  await expect(overlay).toBeHidden();

  // Tapping a timer chip unlinks the cardio menu.
  await page.getByTestId("preset-chip").nth(1).click();
  await expect(card(page, "ランニング")).toHaveAttribute("aria-pressed", "false");
  await expect(summary(page)).not.toHaveAttribute("data-linked", "cardio");
  await expect(page.getByTestId("preset-chip").nth(1)).toHaveAttribute("aria-selected", "true");
});

test("tapping a menu opens the log, records each set's weight and reps, and flick deletes a log row", async ({ page }) => {
  await seedMenus(page);
  await openMenu(page, "スクワット");
  const sheet = page.getByTestId("log-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("スクワット");
  await expect(sheet.getByTestId("set-row")).toHaveCount(3);

  // Each set takes its own typed weight and reps.
  await sheet.getByRole("textbox", { name: "2セット目の重量" }).fill("85");
  await sheet.getByRole("textbox", { name: "2セット目の回数" }).fill("6");
  await sheet.getByTestId("set-add").click();
  await expect(sheet.getByTestId("set-row")).toHaveCount(4);
  await expect(sheet.getByRole("textbox", { name: "4セット目の重量" })).toHaveValue("80");
  await sheet.getByRole("textbox", { name: "4セット目の重量" }).fill("82.5");
  await sheet.getByLabel("1セット目を削除").click();
  await expect(sheet.getByTestId("set-row")).toHaveCount(3);
  await sheet.getByTestId("log-save").click();
  await expect(sheet.getByTestId("log-row")).toHaveCount(1);
  await expect(sheet.getByTestId("log-row")).toContainText("85kg×6 / 80kg×8 / 82.5kg×8");
  await expect(sheet).toContainText("85kg");

  // Next time starts from the last record's sets.
  await page.getByTestId("sheet-scrim").click({ position: { x: 20, y: 20 } });
  await expect(sheet).toBeHidden();
  await openMenu(page, "スクワット");
  await expect(sheet.getByRole("textbox", { name: "1セット目の重量" })).toHaveValue("85");
  await expect(sheet.getByRole("textbox", { name: "3セット目の重量" })).toHaveValue("82.5");

  // A swipe alone deletes nothing; the button does, and it can be undone.
  await swipe(page, sheet.getByTestId("log-row").first(), -220);
  await expect(sheet.getByTestId("log-row")).toHaveCount(1);
  await sheet.getByTestId("log-delete").click();
  await expect(sheet.getByTestId("log-row")).toHaveCount(0);
  await page.getByTestId("toast-undo").click();
  await expect(sheet.getByTestId("log-row")).toHaveCount(1);
  await page.getByTestId("sheet-scrim").click({ position: { x: 20, y: 20 } });
  await expect(sheet).toBeHidden();
});

test("a swipe only shows the delete button; deleting a menu can be undone", async ({ page }) => {
  await seedMenus(page);
  const item = page.locator('[data-testid=menu-item][data-name="デッドリフト"]');
  await swipe(page, card(page, "デッドリフト"), -240);
  await expect(page.getByTestId("menu-item")).toHaveCount(4);
  await expect(page.getByTestId("toast")).toHaveCount(0);
  // Tapping the row closes it again instead of opening the menu.
  await card(page, "デッドリフト").click({ position: { x: 160, y: 20 } });
  await expect(page.getByTestId("log-sheet")).toHaveCount(0);
  await expect(item.getByTestId("menu-delete")).toBeDisabled();
  await swipe(page, card(page, "デッドリフト"), -240);
  await item.getByTestId("menu-delete").click();
  await expect(page.getByTestId("menu-item")).toHaveCount(3);
  await expect(page.getByTestId("toast")).toContainText("デッドリフトを削除");
  await page.getByTestId("toast-undo").click();
  await expect(page.getByTestId("menu-item")).toHaveCount(4);
  await expect(page.getByTestId("menu-item").nth(2)).toHaveAttribute("data-name", "デッドリフト");
});

test("edit a menu from the log sheet", async ({ page }) => {
  await seedMenus(page);
  await openMenu(page, "デッドリフト");
  await page.getByTestId("log-edit").click();
  const editor = page.getByTestId("menu-editor");
  await expect(editor).toBeVisible();
  await editor.getByLabel("種目名").fill("チンニング");
  await editor.getByTestId("menu-save").click();
  await expect(page.getByTestId("menu-item").nth(2)).toHaveAttribute("data-name", "チンニング");
});

test("a menu's default weight and reps are typed in per set", async ({ page }) => {
  await seedMenus(page);
  await openMenu(page, "デッドリフト");
  await page.getByTestId("log-edit").click();
  const editor = page.getByTestId("menu-editor");
  await expect(editor.getByTestId("set-row")).toHaveCount(3);
  await editor.getByTestId("set-add").click();
  await expect(editor.getByTestId("set-row")).toHaveCount(4);
  const values = [["60", "10"], ["100", "5"], ["120", "3"], ["80", "8"]];
  for (const [i, [w, r]] of values.entries()) {
    await editor.getByRole("textbox", { name: `${i + 1}セット目の重量` }).fill(w);
    await editor.getByRole("textbox", { name: `${i + 1}セット目の回数` }).fill(r);
  }
  await editor.getByTestId("menu-save").click();
  await expect(editor).toBeHidden();
  const summary = "60kg×10 / 100kg×5 / 120kg×3 / 80kg×8";
  await expect(card(page, "デッドリフト")).toContainText(summary);

  // The record sheet starts from the planned sets, and the plan survives a reload.
  await page.reload();
  await expect(card(page, "デッドリフト")).toContainText(summary);
  await openMenu(page, "デッドリフト");
  const sheet = page.getByTestId("log-sheet");
  await expect(sheet.getByTestId("set-row")).toHaveCount(4);
  await expect(sheet.getByRole("textbox", { name: "3セット目の重量" })).toHaveValue("120");
  await expect(sheet.getByRole("textbox", { name: "3セット目の回数" })).toHaveValue("3");
});

test("drag the grip to reorder menus", async ({ page }) => {
  await seedMenus(page);
  const grip = page.locator('[data-testid=menu-item][data-name="ランニング"] [data-testid=menu-grip]');
  const box = (await grip.boundingBox())!;
  const first = (await page.getByTestId("menu-item").first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - ((box.y - first.y + 20) * i) / 20);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await expect(page.getByTestId("menu-item").first()).toHaveAttribute("data-name", "ランニング");
});

test("choose, edit and add interval timers", async ({ page }) => {
  await page.getByTestId("preset-chip").nth(1).click();
  await expect(summary(page)).toContainText("40");
  await expect(page.getByTestId("preset-chip").nth(1)).toHaveAttribute("aria-selected", "true");

  // Tapping the active chip opens its editor.
  await page.getByTestId("preset-chip").nth(1).click();
  const editor = page.getByTestId("preset-editor");
  await expect(editor).toBeVisible();
  await editor.getByTestId("preset-rounds").getByLabel("セット数を増やす").click();
  await editor.getByTestId("preset-save").click();
  await expect(summary(page)).toContainText("×7");

  await page.getByTestId("preset-add").click();
  await editor.getByLabel("タイマー名").fill("Quick");
  await editor.getByTestId("preset-save").click();
  await expect(page.getByTestId("preset-chip")).toHaveCount(6);
  await expect(page.getByTestId("preset-chip").last()).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("preset-chip").last()).toContainText("Quick");
});

test("runs the interval timer: ready, work, rest, pause, skip, done, record", async ({ page }) => {
  await seedMenus(page);
  await openMenu(page, "ベンチプレス");
  await closeSheet(page);
  // Short timer: 5s work / 5s rest x 2.
  await page.getByTestId("preset-add").click();
  const editor = page.getByTestId("preset-editor");
  await editor.getByRole("textbox", { name: "WORK", exact: true }).fill("5");
  await editor.getByRole("textbox", { name: "REST", exact: true }).fill("5");
  await editor.getByRole("textbox", { name: "セット数", exact: true }).fill("2");
  await editor.getByTestId("preset-save").click();
  await expect(editor).toBeHidden();

  await page.getByTestId("start-button").click();
  const overlay = page.getByTestId("timer-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText("ベンチプレス");
  await expect(page.getByTestId("timer-phase")).toHaveText("READY");

  // The countdown actually moves.
  const clock = page.getByTestId("timer-clock");
  const before = await clock.getAttribute("data-sec");
  await page.waitForTimeout(1300);
  expect(await clock.getAttribute("data-sec")).not.toBe(before);

  await page.getByTestId("timer-skip").click();
  await expect(page.getByTestId("timer-phase")).toHaveText("WORK");
  await expect(page.getByTestId("timer-round")).toHaveText("1 / 2");

  // Pause freezes the clock.
  await page.getByTestId("timer-pause").click();
  const frozen = await clock.getAttribute("data-sec");
  await page.waitForTimeout(1500);
  expect(await clock.getAttribute("data-sec")).toBe(frozen);
  await page.getByTestId("timer-pause").click();

  // Let a phase change happen on its own.
  await expect(page.getByTestId("timer-phase")).toHaveText("REST", { timeout: 8000 });
  await page.getByTestId("timer-skip").click();
  await expect(page.getByTestId("timer-round")).toHaveText("2 / 2");
  await page.getByTestId("timer-skip").click();

  await expect(page.getByTestId("timer-done")).toBeVisible();
  await expect(overlay).toHaveAttribute("data-phase", "done");
  await page.getByTestId("record-save").click();
  await expect(overlay).toBeHidden();

  await openMenu(page, "ベンチプレス");
  await expect(page.getByTestId("log-sheet").getByTestId("log-row")).toHaveCount(1);
  await expect(page.getByTestId("log-sheet").getByTestId("log-row")).toContainText("60kg × 10 × 2");
});

test("rest-only timer and closing a running timer", async ({ page }) => {
  await page.getByTestId("preset-chip").nth(3).click();
  await page.getByTestId("start-button").click();
  await expect(page.getByTestId("timer-phase")).toHaveText("REST");
  await expect(page.getByTestId("timer-clock")).toHaveText(/^(1:00|59|58)$/);
  await page.getByTestId("timer-close").click();
  await expect(page.getByTestId("timer-overlay")).toBeHidden();
});

test("data persists across reloads", async ({ page }) => {
  await page.getByTestId("menu-add").click();
  await page.locator("[data-testid=lib-tab][data-cat=legs]").click();
  await page.locator('[data-testid=lib-item][data-name="レッグプレス"]').click();
  await page.getByTestId("lib-submit").click();
  await openMenu(page, "レッグプレス");
  await page.reload();
  await expect(card(page, "レッグプレス")).toBeVisible();
  await expect(card(page, "レッグプレス")).toHaveAttribute("aria-pressed", "true");
});

test("sheet closes when dragged down by its handle", async ({ page }) => {
  await page.getByTestId("menu-add").click();
  const sheet = page.getByTestId("library-sheet");
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(700); // let the open spring settle
  const box = (await sheet.boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + 12);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(x, box.y + 12 + 30 * i);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await expect(sheet).toBeHidden();
});

test("account sheet opens and reflects auth configuration", async ({ page }) => {
  const config = await (await page.request.get("/api/config")).json();
  await page.getByTestId("account-button").click();
  await expect(page.getByTestId("account-sheet")).toBeVisible();
  if (config.googleClientId) await expect(page.getByTestId("google-button")).toBeAttached();
  else await expect(page.getByTestId("auth-unavailable")).toBeVisible();
});

test("API guards: session required, bad credentials rejected", async ({ request }) => {
  expect((await request.get("/api/me")).status()).toBe(401);
  expect((await request.get("/api/data")).status()).toBe(401);
  expect((await request.put("/api/data", { data: { data: {}, updatedAt: 1 } })).status()).toBe(401);
  const forged = await request.get("/api/me", { headers: { cookie: "rt_session=eyJhbGciOiJIUzI1NiJ9.e30.x" } });
  expect(forged.status()).toBe(401);
  const login = await request.post("/api/auth/google", { data: { credential: "not-a-jwt" } });
  expect([401, 503]).toContain(login.status());
  expect((await request.get("/api/nope")).status()).toBe(404);
});

test("adding menus: the add button sits on its own band, never over the list", async ({ page }) => {
  await page.getByTestId("menu-add").click();
  const sheet = page.getByTestId("library-sheet");
  await sheet.locator("[data-testid=lib-tab][data-cat=back]").click();
  await sheet.getByTestId("lib-item").first().click();
  const footer = sheet.getByTestId("sheet-footer");
  await expect(footer.getByTestId("lib-submit")).toHaveText("1件をメニューに追加");
  // Scrolled to the very bottom, the last row and the custom-name field still end above the button.
  await sheet.getByTestId("lib-custom-input").scrollIntoViewIfNeeded();
  const input = (await sheet.getByTestId("lib-custom-input").boundingBox())!;
  const band = (await footer.boundingBox())!;
  expect(input.y + input.height).toBeLessThanOrEqual(band.y + 1);
});

test("menu cards show the full name; the memo lives only in the record sheet", async ({ page }) => {
  await seedMenus(page);
  const long = "インクラインダンベルベンチプレス（ニュートラルグリップ・低角度）";
  await page.getByTestId("menu-add").click();
  await page.getByTestId("lib-custom-input").fill(long);
  await page.getByTestId("lib-custom-add").click();
  await page.getByTestId("lib-submit").click();
  const name = page.locator(`[data-testid=menu-item][data-name="${long}"] [data-testid=menu-name]`);
  await expect(name).toContainText(long);
  // Not cut off: the text wraps instead of overflowing with an ellipsis.
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).textOverflow !== "ellipsis")).toBe(true);

  // The memo is the day's note: written and shown in one place, the record sheet. Not on the card, not in the editor.
  await openMenu(page, "スクワット");
  await page.getByTestId("log-sheet").getByTestId("memo-input").fill("膝はつま先と同じ向き");
  await closeSheet(page);
  await expect(card(page, "スクワット")).not.toContainText("膝はつま先と同じ向き");
  await openMenu(page, "スクワット");
  await expect(page.getByTestId("log-sheet").getByTestId("memo-input")).toHaveValue("膝はつま先と同じ向き");
  await page.getByTestId("log-edit").click();
  const editor = page.getByTestId("menu-editor");
  await expect(editor).toBeVisible();
  await expect(editor.getByTestId("memo-input")).toHaveCount(0);
  await editor.getByTestId("sheet-footer").getByTestId("menu-save").click();
  await expect(editor).toBeHidden();
  await openMenu(page, "スクワット");
  await expect(page.getByTestId("log-sheet").getByTestId("memo-input")).toHaveValue("膝はつま先と同じ向き");
  await closeSheet(page);
  await page.reload();
  await expect(card(page, "スクワット")).toBeVisible();
});

test("a running timer shows its time outside the app and can be stopped", async ({ page }) => {
  await seedMenus(page);
  await card(page, "ランニング").click();
  await closeSheet(page);
  await page.getByTestId("start-button").click();
  await expect(page.getByTestId("timer-overlay")).toBeVisible();
  // The tab title carries the phase and the time left, and the end clock is shown.
  await expect.poll(() => page.title()).toMatch(/残り \d+:\d{2} · REPS$/);
  await expect(page.getByTestId("timer-end")).toHaveText(/^\d{2}:\d{2} に終了$/);
  await page.getByTestId("timer-stop").click();
  await expect(page.getByTestId("timer-done")).toBeVisible();
  await expect.poll(() => page.title()).toBe("REPS");
});

test("a new day starts with an empty menu list; records stay and re-added menus come back with their plan, without the old day's memo", async ({ page }) => {
  // Yesterday's list, with a memo and a record.
  const yesterday = { id: "m1", name: "ベンチプレス", category: "chest", weight: 70, reps: 8, sets: 3, memo: "肩甲骨を寄せる" };
  await page.evaluate((ex) => {
    const log = { id: "l1", exerciseId: ex.id, at: Date.now() - 86400_000, weight: 70, reps: 8, sets: 3, name: ex.name, category: ex.category };
    localStorage.setItem("rep-timer", JSON.stringify({ state: { exercises: [ex], logs: [log], menuDay: "2000-01-01" }, version: 2 }));
  }, yesterday);
  await page.reload();
  await expect(page.getByTestId("timer-panel")).toBeVisible();
  await expect(page.getByTestId("menu-item")).toHaveCount(0);
  await expect(page.getByText("今日のメニューを追加")).toBeVisible();

  // The library shows the last plan and adding it restores plan and history; the memo was for that day.
  await page.getByTestId("menu-add").click();
  const item = page.locator('[data-testid=lib-item][data-name="ベンチプレス"]');
  await expect(item).toContainText("前回 70kg × 8 × 3");
  await item.click();
  await page.getByTestId("lib-submit").click();
  await expect(card(page, "ベンチプレス")).toContainText("70kg × 8 × 3");
  await openMenu(page, "ベンチプレス");
  await expect(page.getByTestId("log-sheet").getByTestId("memo-input")).toHaveValue("");
  await expect(page.getByTestId("log-sheet").getByTestId("log-row")).toHaveCount(1);
});

test("sync merges records: a stale device's copy cannot wipe records made on another device", async ({ page }) => {
  const login = await page.request.post("/api/dev/login", { data: { id: "e2e-sync", email: "sync@example.test" } });
  test.skip(login.status() === 404, "test sign-in is only available locally");
  const snap = (logs: { id: string; at: number }[], extra = {}) => ({
    exercises: [],
    presets: [],
    customLibrary: [],
    unit: "kg",
    logs: logs.map((l) => ({ ...l, exerciseId: "m1", weight: 60, reps: 10, sets: 3, name: "ベンチプレス", category: "chest" })),
    ...extra,
  });
  // The phone records on 11/1 …
  await page.request.put("/api/data", { data: { data: snap([{ id: "nov1", at: 2 }, { id: "oct31", at: 1 }]), updatedAt: 100 } });
  // … then a tab left open since 10/31 saves a change with a newer timestamp.
  const res = await (await page.request.put("/api/data", { data: { data: snap([{ id: "oct31", at: 1 }], { unit: "lb" }), updatedAt: 200 } })).json();
  expect(res.data.logs.map((l: { id: string }) => l.id)).toEqual(["nov1", "oct31"]);
  expect(res.data.unit).toBe("lb");
  // A deletion is remembered and wins over the copy that still has it.
  const del = await (await page.request.put("/api/data", { data: { data: snap([{ id: "oct31", at: 1 }], { deletedLogs: ["nov1"] }), updatedAt: 300 } })).json();
  expect(del.data.logs.map((l: { id: string }) => l.id)).toEqual(["oct31"]);

  // The app adopts the merged copy: the 11/1 record shows up on this device.
  await page.request.put("/api/data", { data: { data: snap([{ id: "back", at: Date.now() }]), updatedAt: 400 } });
  await page.reload();
  await page.getByTestId("calendar-button").click();
  await expect(page.getByTestId("calendar")).toContainText("ベンチプレス");
});

test("deleting a menu keeps its records: history stays in the calendar and comes back when it is added again", async ({ page }) => {
  await seedMenus(page);
  await openMenu(page, "デッドリフト");
  await page.getByTestId("log-save").click();
  await expect(page.getByTestId("log-sheet").getByTestId("log-row")).toHaveCount(1);
  await closeSheet(page);
  await expect(page.getByTestId("log-sheet")).toBeHidden();
  await swipe(page, card(page, "デッドリフト"), -240);
  await page.locator('[data-testid=menu-item][data-name="デッドリフト"]').getByTestId("menu-delete").click();
  await expect(page.getByTestId("toast")).toContainText("デッドリフトを削除");
  // The delete used to wipe the records once the undo toast was gone.
  await expect(page.getByTestId("toast")).toBeHidden({ timeout: 10000 });

  // Still there after a reload, and readable per exercise without the menu being in today's list.
  await page.reload();
  await page.getByTestId("calendar-button").click();
  const item = page.locator('[data-testid=history-item][data-name="デッドリフト"]');
  await expect(item).toContainText("1回");
  await item.click();
  const history = page.getByTestId("history-sheet");
  await expect(history.getByTestId("log-row")).toHaveCount(1);
  await expect(history.getByTestId("e1rm-lock")).toBeVisible();
  await page.getByTestId("sheet-scrim").last().click({ position: { x: 20, y: 20 } });
  await expect(history).toBeHidden();
  await page.getByTestId("cal-close").click();

  // Added again, the menu finds its history.
  await page.getByTestId("menu-add").click();
  const sheet = page.getByTestId("library-sheet");
  await sheet.locator("[data-testid=lib-tab][data-cat=back]").click();
  await sheet.locator('[data-testid=lib-item][data-name="デッドリフト"]').click();
  await sheet.getByTestId("lib-submit").click();
  await openMenu(page, "デッドリフト");
  await expect(page.getByTestId("log-sheet").getByTestId("log-row")).toHaveCount(1);
});

test("cardio: typing the time sets the timer and records nothing; running the timer records it once", async ({ page }) => {
  await seedMenus(page);
  await card(page, "ランニング").click();
  const sheet = page.getByTestId("log-sheet");
  // One cell each: digits fill from the right, and ± moves the same time.
  const work = sheet.getByRole("textbox", { name: "運動", exact: true });
  await work.fill("1200");
  await expect(work).toHaveValue("12:00");
  await sheet.getByLabel("運動を増やす").click();
  await expect(work).toHaveValue("12:30");
  await sheet.getByRole("textbox", { name: "休憩", exact: true }).fill("45");
  await expect(sheet.getByRole("textbox", { name: "休憩", exact: true })).toHaveValue("0:45");
  await expect(sheet.getByTestId("cardio-fields").locator("input")).toHaveCount(3);
  await expect(sheet.getByTestId("log-row")).toHaveCount(0);
  await closeSheet(page);

  // The time is the timer's setting, and it survives a reload.
  await page.reload();
  await card(page, "ランニング").click();
  await expect(sheet.getByRole("textbox", { name: "運動", exact: true })).toHaveValue("12:30");
  await expect(sheet.getByTestId("log-row")).toHaveCount(0);
  await sheet.getByTestId("cardio-start").click();
  const overlay = page.getByTestId("timer-overlay");
  await expect(overlay).toContainText("12分30秒 / 休憩45秒");

  // Stopped before any work: no record.
  await page.getByTestId("timer-stop").click();
  await expect(page.getByTestId("cardio-not-recorded")).toBeVisible();
  await page.getByTestId("done-close").click();
  await expect(summary(page)).toContainText("12:30");

  // Run to the end: one record of what was done, which can be taken back.
  await page.getByTestId("start-button").click();
  await page.getByTestId("timer-skip").click();
  await page.getByTestId("timer-skip").click();
  await expect(page.getByTestId("cardio-recorded")).toContainText("12分30秒");
  await page.getByTestId("cardio-undo").click();
  await expect(page.getByTestId("cardio-undone")).toBeVisible();
  await page.getByTestId("done-close").click();
  await page.getByTestId("start-button").click();
  await page.getByTestId("timer-skip").click();
  await page.getByTestId("timer-skip").click();
  await expect(page.getByTestId("cardio-recorded")).toContainText("12分30秒");
  await page.getByTestId("done-close").click();
  await card(page, "ランニング").click();
  await expect(sheet.getByTestId("log-row")).toHaveCount(1);
  await expect(sheet.getByTestId("log-row").first()).toContainText("12分30秒");
});

test("cardio shows the time left as live status for the lock screen and notification centre, and it can be turned off", async ({ page }) => {
  const title = () => page.evaluate(() => navigator.mediaSession.metadata?.title ?? "");
  await seedMenus(page);
  await card(page, "ランニング").click();
  await closeSheet(page);
  await page.getByTestId("start-button").click();
  const button = page.getByTestId("timer-notify");
  await expect(button).toHaveAttribute("data-on", "true");
  await expect.poll(title).toMatch(/残り \d+:\d{2}$/);
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.playbackState)).toBe("playing");
  // Browsers send "pause" on their own as the audio starts; the timer must keep running through it.
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("timer-end")).toHaveText(/に終了$/);
  const first = await title();
  await expect.poll(title).not.toBe(first);
  expect(await page.evaluate(() => navigator.mediaSession.metadata?.artist)).toBe("ランニング");

  // Off: the session ends, and the choice is remembered for the next timer.
  await button.click();
  await expect(button).toHaveAttribute("data-on", "false");
  await expect.poll(title).toBe("");
  await page.getByTestId("timer-close").click();
  await page.getByTestId("start-button").click();
  await expect(button).toHaveAttribute("data-on", "false");
  await button.click();
  await expect.poll(title).toMatch(/残り/);

  // Closing the timer ends it.
  await page.getByTestId("timer-close").click();
  await expect.poll(title).toBe("");
});

test("a new day: last session's menus come back with one tap", async ({ page }) => {
  await page.evaluate(() => {
    const yesterday = Date.now() - 86400000;
    const log = (id: string, name: string, category: string, weight: number, at: number) => ({ id, exerciseId: id, at, weight, reps: 8, sets: 3, name, category });
    localStorage.setItem("rep-timer", JSON.stringify({ state: {
      exercises: [],
      logs: [log("b", "スクワット", "legs", 100, yesterday + 1000), log("a", "ベンチプレス", "chest", 70, yesterday), log("c", "カール", "arms", 10, yesterday - 86400000 * 3)],
    }, version: 2 }));
  });
  await page.reload();
  const button = page.getByTestId("add-last-session");
  await expect(button).toContainText("2種目");
  await button.click();
  // In the order they were done, with last time's numbers; the button goes once the list has menus.
  await expect(page.getByTestId("menu-item")).toHaveCount(2);
  await expect(page.getByTestId("menu-item").first()).toHaveAttribute("data-name", "ベンチプレス");
  await expect(card(page, "スクワット")).toContainText("100kg × 8 × 3");
  await expect(button).toHaveCount(0);
});

test("recording: last time is on show, one tap adds to every set, and saving says how it compares", async ({ page }) => {
  await page.evaluate(() => {
    const exercises = [{ id: "m", name: "ベンチプレス", category: "chest", weight: 60, reps: 10, sets: 3 }];
    const logs = [{ id: "l", exerciseId: "m", at: Date.now() - 86400000 * 2, weight: 60, reps: 10, sets: 3, name: "ベンチプレス", category: "chest" }];
    localStorage.setItem("rep-timer", JSON.stringify({ state: { exercises, logs }, version: 2 }));
  });
  await page.reload();
  await card(page, "ベンチプレス").click();
  const sheet = page.getByTestId("log-sheet");
  await expect(sheet.getByTestId("prev-record")).toContainText("60kg × 10 × 3");
  await sheet.getByTestId("bump-weight").click();
  for (const i of [1, 2, 3]) await expect(sheet.getByRole("textbox", { name: `${i}セット目の重量` })).toHaveValue("62.5");
  await sheet.getByTestId("bump-reps").click();
  await expect(sheet.getByRole("textbox", { name: "3セット目の回数" })).toHaveValue("11");
  await sheet.getByTestId("log-save").click();
  // 62.5 x 11 x 3 = 2062.5 against 60 x 10 x 3 = 1800.
  await expect(page.getByTestId("toast")).toContainText("自己ベスト更新 62.5kg");
  await expect(page.getByTestId("toast")).toContainText("+15%");
});

test("a set's weight and reps copy to the next set with one tap", async ({ page }) => {
  await page.evaluate(() => {
    const exercises = [{ id: "m", name: "ベンチプレス", category: "chest", weight: 60, reps: 10, sets: 3 }];
    localStorage.setItem("rep-timer", JSON.stringify({ state: { exercises, logs: [] }, version: 2 }));
  });
  await page.reload();
  await card(page, "ベンチプレス").click();
  const sheet = page.getByTestId("log-sheet");
  await sheet.getByRole("textbox", { name: "1セット目の重量" }).fill("70");
  await sheet.getByRole("textbox", { name: "1セット目の回数" }).fill("8");
  // One button between each pair of sets, none under the last.
  await expect(sheet.getByTestId("copy-down")).toHaveCount(2);
  await sheet.getByLabel("1セット目の重量と回数を2セット目にコピー").click();
  await expect(sheet.getByRole("textbox", { name: "2セット目の重量" })).toHaveValue("70");
  await expect(sheet.getByRole("textbox", { name: "2セット目の回数" })).toHaveValue("8");
  await expect(sheet.getByRole("textbox", { name: "3セット目の重量" })).toHaveValue("60");
  await sheet.getByLabel("2セット目の重量と回数を3セット目にコピー").click();
  await expect(sheet.getByRole("textbox", { name: "3セット目の回数" })).toHaveValue("8");
  // It sits in the gap and covers no field.
  const button = (await sheet.getByTestId("copy-down").first().boundingBox())!;
  for (const name of ["2セット目の重量", "1セット目の重量"]) {
    const field = (await sheet.getByRole("textbox", { name }).boundingBox())!;
    expect(button.x + button.width <= field.x || button.y + button.height <= field.y || button.y >= field.y + field.height).toBe(true);
  }
});

test("advanced: records reach an Apps Script spreadsheet: added, changed and deleted", async ({ page }) => {
  const login = await page.request.post("/api/dev/login", { data: { id: "e2e-sheet", email: "sheet@example.test" } });
  test.skip(login.status() === 404, "test sign-in and the stand-in sheet are only available locally");
  await page.request.delete("/api/dev/sheet");
  await page.reload();
  const rows = async () => (await (await page.request.get("/api/dev/sheet")).json()).rows as { id: string; name: string; weightKg: number; volumeKg: number; category: string }[];

  await page.getByTestId("account-button").click();
  const link = page.getByTestId("sheet-link");
  await expect(link.getByTestId("sheet-status")).toHaveText("未連携");
  await link.getByTestId("sheet-script-toggle").click();
  // Only an Apps Script web app URL is accepted, and a wrong token shows as an error.
  await link.getByTestId("sheet-url").fill("https://example.com/collect");
  await link.getByTestId("sheet-token").fill("dev-sheet-token");
  await link.getByTestId("sheet-save").click();
  await expect(link.getByTestId("sheet-status")).toContainText("script.google.com");
  const origin = new URL(page.url()).origin;
  await link.getByTestId("sheet-url").fill(`${origin}/api/dev/sheet`);
  await link.getByTestId("sheet-token").fill("wrong-token-1");
  await link.getByTestId("sheet-save").click();
  await expect(link.getByTestId("sheet-status")).toContainText("合言葉");
  await link.getByTestId("sheet-token").fill("dev-sheet-token");
  await link.getByTestId("sheet-save").click();
  await expect(link.getByTestId("sheet-status")).toContainText("連携中");

  // A record synced from the app becomes a row; an edit updates the same row; a deletion removes it.
  const log = (weight: number) => ({ id: "s1", exerciseId: "m1", at: Date.now(), weight, reps: 10, sets: 3, name: "ベンチプレス", category: "chest" });
  const put = (logs: unknown[], updatedAt: number, deletedLogs: string[] = []) =>
    page.request.put("/api/data", { data: { data: { exercises: [], presets: [], customLibrary: [], unit: "kg", logs, deletedLogs }, updatedAt } });
  await put([log(60)], Date.now());
  await expect.poll(rows).toEqual([expect.objectContaining({ id: "s1", name: "ベンチプレス", category: "胸", weightKg: 60, volumeKg: 1800 })]);
  await put([log(62.5)], Date.now() + 1);
  await expect.poll(async () => (await rows()).map((r) => r.weightKg)).toEqual([62.5]);
  await put([], Date.now() + 2, ["s1"]);
  await expect.poll(rows).toEqual([]);

  // Sending everything again never duplicates rows.
  // (A deleted id stays deleted, so these are new records.)
  await put([{ ...log(70), id: "s2" }, { ...log(80), id: "s3" }], Date.now() + 3);
  await expect.poll(async () => (await rows()).length).toBe(2);
  await link.getByTestId("sheet-resend").click();
  await expect(link.getByTestId("sheet-status")).toContainText("2件を送りました");
  expect(await rows()).toHaveLength(2);

  await link.getByTestId("sheet-unlink").click();
  await expect(link.getByTestId("sheet-status")).toContainText("未連携");
});

test("easy spreadsheet link: one Google consent, then a new sheet or the user's own PFC sheet", async ({ page }) => {
  const login = await page.request.post("/api/dev/login", { data: { id: "e2e-gsheet", email: "gsheet@example.test" } });
  test.skip(login.status() === 404, "test sign-in and the stand-in Google are only available locally");
  await page.request.delete("/api/dev/google/books");
  const log = (id: string, weight: number) => ({ id, exerciseId: "m1", at: Date.now(), weight, reps: 10, sets: 3, name: "ベンチプレス", category: "chest" });
  const put = (logs: unknown[], updatedAt: number, deletedLogs: string[] = []) =>
    page.request.put("/api/data", { data: { data: { exercises: [], presets: [], customLibrary: [], unit: "kg", logs, deletedLogs }, updatedAt } });
  await put([log("g1", 60)], Date.now());
  const books = async () => (await (await page.request.get("/api/dev/google/books")).json()) as Record<string, { title: string; tabs: { title: string; rows: unknown[][] }[] }>;
  const records = async (id: string) => (await books())[id]?.tabs.find((t) => t.title === "筋トレ記録")?.rows.map((r) => r[0]) ?? [];

  await page.reload();
  await page.getByTestId("account-button").click();
  const link = page.getByTestId("sheet-link");
  await expect(link.getByTestId("sheet-status")).toHaveText("未連携");
  // No URL, no passphrase: one button, Google's consent, and back in the settings with a filled sheet.
  await expect(link.getByTestId("sheet-url")).toBeHidden();
  await link.getByTestId("sheet-google-new").click();
  await expect(page.getByTestId("toast")).toContainText("スプレッドシートと連携しました");
  await expect(page).toHaveURL(/\/$/);
  await expect(link.getByTestId("sheet-status")).toContainText("「REPS 筋トレ記録」に連携中");
  await expect(link.getByTestId("sheet-open")).toHaveAttribute("href", /docs\.google\.com\/spreadsheets\/d\/made-/);
  const made = Object.keys(await books()).find((id) => id.startsWith("made-"))!;
  expect(await records(made)).toEqual(["記録ID", "g1"]);
  // New records and deletions follow within seconds.
  await put([log("g1", 60), log("g2", 70)], Date.now() + 1);
  await expect.poll(() => records(made)).toEqual(["記録ID", "g1", "g2"]);
  await put([log("g2", 70)], Date.now() + 2, ["g1"]);
  await expect.poll(() => records(made)).toEqual(["記録ID", "g2"]);
  await link.getByTestId("sheet-unlink").click();
  await expect(link.getByTestId("sheet-status")).toHaveText(/^未連携/);

  // Linking to the PFC sheet: the Picker opens on return; the records get their own tab, the weight tab is untouched.
  await link.getByTestId("sheet-google-pick").click();
  await expect(link.getByTestId("sheet-status")).toContainText("「PFC管理」に連携中");
  await expect(link.getByTestId("sheet-status")).toContainText("1件を書き込みました");
  const pfc = (await books()).pfc;
  expect(pfc.tabs.map((t) => t.title)).toEqual(["体重", "筋トレ記録"]);
  expect(pfc.tabs[0].rows).toHaveLength(2);
  expect(await records("pfc")).toEqual(["記録ID", "g2"]);
  await link.getByTestId("sheet-resend").click();
  await expect(link.getByTestId("sheet-status")).toContainText("1件を送りました");
  expect(await records("pfc")).toEqual(["記録ID", "g2"]);
  await link.getByTestId("sheet-unlink").click();
  await expect(link.getByTestId("sheet-status")).toHaveText(/^未連携/);

  // A forged return from Google is refused.
  await page.goto("/api/sheets/google/callback?code=dev-code&state=forged");
  await expect(page.getByTestId("toast")).toContainText("連携できませんでした");
  await expect(page.getByTestId("sheet-link").getByTestId("sheet-status")).toHaveText("未連携");
});

test("easy spreadsheet link: a link URL to paste, one row per day, that can be renewed or stopped", async ({ page }) => {
  const login = await page.request.post("/api/dev/login", { data: { id: "e2e-feed", email: "feed@example.test" } });
  test.skip(login.status() === 404, "test sign-in is only available locally");
  await page.request.put("/api/data", {
    data: { data: { exercises: [], presets: [], customLibrary: [], unit: "kg", logs: [{ id: "f1", exerciseId: "m", at: Date.now(), weight: 60, reps: 10, sets: 3, name: "スクワット", category: "legs" }], deletedLogs: [] }, updatedAt: Date.now() },
  });
  await page.reload();
  await page.getByTestId("account-button").click();
  const link = page.getByTestId("sheet-link");
  await link.getByTestId("sheet-feed-toggle").click();
  await link.getByTestId("sheet-feed-make").click();
  const shown = link.getByTestId("sheet-feed-url");
  await expect(shown).toHaveText(/^http.+\/api\/feed\/[\w-]+\.csv$/);
  const url = (await shown.textContent())!;
  await expect(link.getByTestId("sheet-feed-formula")).toHaveAttribute("data-formula", `=IFERROR(IMPORTDATA("${url}"),IMPORTDATA("${url}?r=2"))`);
  const csv = await page.request.get(url);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  const lines = (await csv.text()).trim().split(/\r?\n/);
  // The shape the PFC sheet reads: 日付 and セット数 are looked up by name.
  expect(lines[0]).toBe("日付,セット数,胸,背中,肩,腕,脚,腹筋,その他,有酸素分,総挙上量kg");
  expect(lines[1]).toMatch(/^\d{4}-\d{2}-\d{2},3,0,0,0,0,3,0,0,0,1800$/);
  const records = (await (await page.request.get(`${url}?view=records`)).text()).split(/\r?\n/);
  expect(records[0]).toBe("記録ID,日時,日付,種目,部位,重量(kg),回数,セット,総挙上(kg),有酸素(分)");
  // Renewing retires the old address; stopping retires them all.
  await link.getByTestId("sheet-feed-renew").click();
  await expect(shown).not.toHaveText(url);
  expect((await page.request.get(url)).status()).toBe(404);
  const renewed = (await shown.textContent())!;
  expect((await page.request.get(renewed)).status()).toBe(200);
  await link.getByTestId("sheet-feed-stop").click();
  await expect(link.getByTestId("sheet-feed-make")).toBeVisible();
  expect((await page.request.get(renewed)).status()).toBe(404);
});
