import { expect, test } from "@playwright/test";

test("SamePlace discovery and invitation endpoints stay private when disabled", async ({ request }) => {
  const base = "/portfolio/sameplace/api";
  for (const path of ["social/catalogue", "social/invitations"]) {
    expect((await request.get(`${base}/${path}`)).status()).toBe(404);
  }
  for (const path of ["social/search", "social/contact", "social/contact_rooms", "social/invite_answer", "rooms/friday/invite_friend"]) {
    expect((await request.post(`${base}/${path}`, { data: {} })).status()).toBe(404);
  }
});
