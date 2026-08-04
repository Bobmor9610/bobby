import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getDefaultHomeSettings,
  isLegacyHomeGalleryImageUrl,
  readFooterSettings,
  readHomeSettings,
} from "../src/services/settingsService.js";

function mockDatabase(settings = {}) {
  return { settings };
}

describe("settings reads", () => {
  it("returns default footer settings when no row exists", async () => {
    const footer = await readFooterSettings(
      {},
      mockDatabase({
        getFooterSettingsRow: async () => null,
      })
    );

    assert.equal(footer.copyrightText, "© 2026 Professional Customer Care");
    assert.equal(footer.customerServiceLinks.some((link) => link.label === "WhatsApp"), true);
  });

  it("parses stored footer JSON arrays and rejects legacy internal copy", async () => {
    const modernFooter = await readFooterSettings(
      {},
      mockDatabase({
        getFooterSettingsRow: async () => ({
          about_text: "Professional customer support",
          useful_links_json: JSON.stringify([{ label: "Home", url: "/" }]),
          customer_service_links_json: "not-json",
          social_links_json: JSON.stringify([{ platform: "x", url: "https://example.test" }]),
          copyright_text: "Copyright",
        }),
      })
    );
    const legacyFooter = await readFooterSettings(
      {},
      mockDatabase({
        getFooterSettingsRow: async () => ({
          about_text: "internal operations only",
          useful_links_json: "[]",
          customer_service_links_json: "[]",
          social_links_json: "[]",
          copyright_text: "Legacy",
        }),
      })
    );

    assert.deepEqual(modernFooter.usefulLinks, [{ label: "Home", url: "/" }]);
    assert.deepEqual(modernFooter.customerServiceLinks, []);
    assert.deepEqual(modernFooter.socialLinks, [{ platform: "x", url: "https://example.test" }]);
    assert.notEqual(legacyFooter.copyrightText, "Legacy");
  });

  it("returns default home settings when stored content is missing or legacy", async () => {
    const missing = await readHomeSettings(
      {},
      mockDatabase({
        getHomeSettingsRow: async () => null,
      })
    );
    const legacy = await readHomeSettings(
      {},
      mockDatabase({
        getHomeSettingsRow: async () => ({
          hero_kicker: "Old",
          hero_title: "Old title",
          hero_subtitle: "Old subtitle",
          primary_button_text: "Old",
          primary_button_url: "#old",
          secondary_button_text: "Old",
          secondary_button_url: "#old",
          stats_json: JSON.stringify({ contentVersion: 3, stats: [{ value: "1", label: "old" }] }),
        }),
      })
    );

    assert.deepEqual(missing, getDefaultHomeSettings());
    assert.deepEqual(legacy, getDefaultHomeSettings());
  });

  it("merges modern home settings with defaults and filters legacy gallery images", async () => {
    const home = await readHomeSettings(
      {},
      mockDatabase({
        getHomeSettingsRow: async () => ({
          hero_kicker: "Care",
          hero_title: "Modern title",
          hero_subtitle: "Modern subtitle",
          primary_button_text: "Start",
          primary_button_url: "#start",
          secondary_button_text: "WhatsApp",
          secondary_button_url: "https://wa.me/1",
          stats_json: JSON.stringify({
            contentVersion: 4,
            heroNote: "A clear note",
            heroHighlights: ["Fast", "", "Clear"],
            stats: [{ value: "24", label: "Hours" }],
            aboutTitle: "About",
            aboutText: "About text",
            services: ["Follow up"],
            galleryImages: [
              { title: "Legacy", caption: "Old", imageUrl: "/home-gallery-1.jpg" },
              { title: "Modern", caption: "New", imageUrl: "/modern.jpg" },
            ],
            phone: "0500000000",
          }),
        }),
      })
    );

    assert.equal(home.contentVersion, 4);
    assert.equal(home.heroTitle, "Modern title");
    assert.deepEqual(home.heroHighlights, ["Fast", "Clear"]);
    assert.deepEqual(home.stats, [{ value: "24", label: "Hours" }]);
    assert.deepEqual(home.galleryImages, [{ title: "Modern", caption: "New", imageUrl: "/modern.jpg" }]);
    assert.equal(home.whatsappNumber, "0500000000");
  });

  it("detects legacy gallery image URLs", () => {
    assert.equal(isLegacyHomeGalleryImageUrl("/home-gallery-2.webp"), true);
    assert.equal(isLegacyHomeGalleryImageUrl("/modern.webp"), false);
  });
});
