import { test } from "node:test";
import assert from "node:assert/strict";
import { openPglite } from "../server/pglite.js";
import { createAdmin } from "../server/db.js";
import { createApp } from "../server/index.js";

// Candidates and other outsiders can't sign in to the HR portal: their emails must not show an
// "Open the HR portal" button or link (the "application received" email used to show one).
test("only staff emails carry the 'Open the HR portal' button and link", async (t) => {
  const mails = [];
  const realFetch = globalThis.fetch;
  const saved = { ...process.env };
  Object.assign(process.env, { RESEND_API_KEY: "test-key", MAIL_FROM: "HR <hr@example.test>", APP_URL: "https://hr.example.test" });
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("api.resend.com")) {
      mails.push(JSON.parse(init.body));
      return new Response("{}", { status: 200 });
    }
    return realFetch(url, init);
  };
  const db = await openPglite();
  const { company } = (await createAdmin(db, { name: "Admin", email: "Admin@Example.test", password: "Admin-password-123", companyName: "Alpha Ltd" })) ?? {};
  const { server, app } = createApp({ db });
  t.after(async () => {
    globalThis.fetch = realFetch;
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    server.close();
    await db.close();
  });
  const companyId = company?.id ?? (await db.prepare("SELECT id FROM companies LIMIT 1").get()).id;
  const sendTo = async (to) => {
    mails.length = 0;
    await app.notify.mail(companyId, to, "We received your application", "Dear Riya,\n\nThank you for applying.\n\nAlpha Ltd");
    for (let i = 0; i < 100 && !mails.length; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(mails.length, 1);
    return mails[0].html;
  };

  const candidate = await sendTo("riya@example.test");
  assert.ok(candidate, "candidates still get the branded email");
  assert.doesNotMatch(candidate, /Open the HR portal/);
  assert.doesNotMatch(candidate, /href="https:\/\/hr\.example\.test"/);

  // A chat invite keeps its own "Open the chat" button.
  mails.length = 0;
  await app.notify.mail(companyId, "riya@example.test", "Chat with HR", "Open the chat here:\n\nhttps://hr.example.test/candidate-chat.html#abc\n\nAlpha Ltd");
  for (let i = 0; i < 100 && !mails.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.match(mails[0].html, /Open the chat/);
  assert.doesNotMatch(mails[0].html, /Open the HR portal/);

  // Staff (any letter case) still get it.
  assert.match(await sendTo("admin@example.test"), /Open the HR portal/);
});
