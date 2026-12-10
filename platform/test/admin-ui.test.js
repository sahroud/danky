import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("advertising admin page contains a syntactically valid browser module", async () => {
  const html = await readFile(new URL("../admin/ads.html", import.meta.url), "utf8");
  const match = html.match(/<script type="module">([\s\S]*?)<\/script>/i);
  assert.ok(match, "module script must exist");
  const browserCode = match[1].replace(/^import .*?;\s*$/gm, "");
  assert.doesNotThrow(() => new Function(browserCode));
  assert.match(html, /SAHROUD Ad Manager/);
  assert.match(html, /X-SAHROUD-ACCOUNT/);
  assert.match(html, /\/v1\/ads\/overview/);
  assert.match(html, /\/v1\/ads\/customers/);
  assert.match(html, /\/v1\/ads\/contracts/);
});

test("central admin portal exposes the advertising manager shortcut", async () => {
  const html = await readFile(new URL("../admin/index.html", import.meta.url), "utf8");
  assert.match(html, /href="ads\.html"/);
  assert.match(html, /SAHROUD Ad Manager/);
});

test("advertising account picker filters out non-manager roles", async () => {
  const html = await readFile(new URL("../admin/ads.html", import.meta.url), "utf8");
  assert.match(html, /filter\(a=>\["owner","admin"\]\.includes\(a\.role\)\)/);
  assert.match(html, /هیچ حسابی با مجوز مدیریت تبلیغات/);
  assert.match(html, /\/v1\/ads\/platform\/accounts/);
  assert.match(html, /id="platformAccountsPanel"/);
  assert.match(html, /مدیر کل تبلیغات/);
});

test("campaign review actions are separate from manual publication and require rejection reason", async () => {
  const html = await readFile(new URL("../admin/ads.html", import.meta.url), "utf8");
  assert.match(html, /approve\.dataset\.action="approve"/);
  assert.match(html, /reject\.dataset\.action="reject"/);
  assert.ok(html.includes('"/v1/ads/campaigns/"+campaignId+"/review"'));
  assert.match(html, /دلیل رد کمپین را وارد کنید \(اجباری\)/);
  assert.match(html, /تأیید به معنی انتشار نیست/);
  assert.match(html, /انتشار آن همچنان نیازمند اقدام دستی جداگانه است/);
});

test("advertising dashboard exposes customer and draft contract forms wired to POST APIs", async () => {
  const html = await readFile(new URL("../admin/ads.html", import.meta.url), "utf8");
  assert.match(html, /id="customerForm"/);
  assert.match(html, /id="contractForm"/);
  assert.match(html, /method:"POST",body:\{display_name:/);
  assert.match(html, /method:"POST",body:\{customer_id:/);
  assert.match(html, /قرارداد به‌صورت پیش‌نویس ثبت شد/);
  assert.match(html, /درخواست تمدید خودکار قرارداد/);
  assert.match(html, /زمان‌بند و اجرای واقعی تمدید خودکار هنوز راه‌اندازی نشده است/);
  assert.match(html, /درخواست‌شده/);
});


test("advertising dashboard clears tenant data before switching accounts and on sign-out", async () => {
  const html = await readFile(new URL("../admin/ads.html", import.meta.url), "utf8");
  assert.match(html, /function clearDashboardData\(\)/);
  assert.match(html, /activeAccount=e\.target\.value;clearDashboardData\(\)/);
  assert.match(html, /clearDashboardData\(\);try\{await loadDashboard\(\)\}catch\(err\)\{clearDashboardData\(\)/);
  assert.match(html, /activeAccount="";clearDashboardData\(\);\$\("dashboard"\)/);
});


test("advertising dashboard ignores stale responses after a newer account load starts", async () => {
  const html = await readFile(new URL("../admin/ads.html", import.meta.url), "utf8");
  assert.match(html, /dashboardLoadId=0/);
  assert.match(html, /const requestAccount=activeAccount;const requestUser=currentUser;const token=await requestUser\.getIdToken\(\)/);
  assert.match(html, /const requestId=\+\+dashboardLoadId;const requestAccount=activeAccount/);
  assert.match(html, /if\(requestId!==dashboardLoadId\|\|requestAccount!==activeAccount\)return/);
  assert.match(html, /if\(requestId===dashboardLoadId&&requestAccount===activeAccount\)showStatus/);
  assert.match(html, /function clearDashboardData\(\)\{dashboardLoadId\+\+/);
});

test("advertising customer and contract forms block duplicate submissions and ignore results after account changes", async () => {
  const html = await readFile(new URL("../admin/ads.html", import.meta.url), "utf8");
  assert.match(html, /function setFormBusy\(form,busy\)/);
  assert.match(html, /if\(form\.dataset\.busy==="true"&&!busy\)return false/);
  assert.match(html, /const submittedAccount=activeAccount;try\{await api\(/);
  assert.match(html, /if\(activeAccount===submittedAccount\)\{showStatus\("dataStatus","مشتری با موفقیت ثبت شد\."/);
  assert.match(html, /if\(activeAccount===submittedAccount\)\{showStatus\("dataStatus","قرارداد به‌صورت پیش‌نویس ثبت شد/);
  assert.match(html, /finally\{setFormBusy\(form,false\)\}/);
});


test("creative image preview is local-only, validates image type and size, and never uploads", async () => {
  const html = await readFile(new URL("../admin/ads.html", import.meta.url), "utf8");
  assert.match(html, /id="creativeFile" type="file" accept="image\/png,image\/jpeg,image\/webp,image\/gif"/);
  assert.match(html, /file\.size>10\*1024\*1024/);
  assert.match(html, /URL\.createObjectURL\(file\)/);
  assert.match(html, /URL\.revokeObjectURL\(localCreativePreviewUrl\)/);
  assert.match(html, /فقط پیش‌نمایش محلی، بدون بارگذاری/);
  assert.doesNotMatch(html, /fetch\([^\n]*creative/i);
});

test("Firebase auth state changes clear tenant data when the session ends", async () => {
  const html = await readFile(new URL("../admin/ads.html", import.meta.url), "utf8");
  assert.match(html, /else\{clearDashboardData\(\);activeAccount="";\$\("dashboard"\)\.classList\.add\("hidden"\);accounts=\[\]\}/);
});
