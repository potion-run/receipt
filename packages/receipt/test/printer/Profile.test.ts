import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Profile from "../../src/printer/Profile.ts";

describe("PrinterProfile", () => {
  it("exposes all 35 source profiles", () => {
    expect(Profile.profileNames).toHaveLength(35);
    expect(Profile.profileNames).toContain("default");
    expect(Profile.profileNames).toContain("CT-S651");
    expect(Profile.profileNames).toContain("simple");
    expect(Record.keys(Profile.profiles)).toEqual(Profile.profileNames);
    expect(Profile.profiles["default"]).toBe(Profile.defaultProfile);
    expect(Profile.defaultProfile.name).toBe("Default");
    expect(Profile.defaultProfile.vendor).toBe("Generic");
  });

  it.effect("decodes and validates every profile through ProfileSchema", () =>
    Effect.gen(function* () {
      for (const name of Profile.profileNames) {
        const profile = Profile.profiles[name];

        expect(profile).toBeDefined();
        expect(Schema.is(Profile.ProfileSchema)(profile)).toBe(true);
        expect(Record.keys(profile?.features ?? {})).toHaveLength(13);

        for (const value of Record.values(profile?.features ?? {})) {
          expect(value).toBeTypeOf("boolean");
        }
      }

      const decoded = yield* Schema.decodeEffect(Profile.ProfileSchema)(Profile.defaultProfile);

      expect(decoded.name).toBe("Default");
      expect(decoded.fonts["0"]?.columns).toBe(42);
    }),
  );

  it("looks up profiles by name and resolves names or profile objects", () => {
    expect(Option.getOrThrow(Profile.getProfile())).toBe(Profile.defaultProfile);
    expect(Option.getOrThrow(Profile.getProfile("default"))).toBe(Profile.defaultProfile);
    expect(Option.isNone(Profile.getProfile("missing"))).toBe(true);

    const ct = Option.getOrThrow(Profile.getProfile("CT-S651"));
    expect(ct.name).toBe("CT-S651");
    expect(ct.vendor).toBe("Citizen");

    expect(Option.getOrThrow(Profile.resolveProfile())).toBe(Profile.defaultProfile);
    expect(Option.getOrThrow(Profile.resolveProfile("CT-S651"))).toBe(ct);
    expect(Option.getOrThrow(Profile.resolveProfile(ct))).toBe(ct);
    expect(Option.isNone(Profile.resolveProfile("missing"))).toBe(true);
  });

  it("reports feature support and defaults missing flags to false", () => {
    const ct = Option.getOrThrow(Profile.getProfile("CT-S651"));
    expect(Profile.supports(ct, "qrCode")).toBe(true);
    expect(Profile.supports(ct, "starCommands")).toBe(false);

    const star = Option.getOrThrow(Profile.getProfile("TSP600"));
    expect(Profile.supports(star, "starCommands")).toBe(true);
    expect(Profile.supports(star, "pulseBel")).toBe(false);

    const display = Option.getOrThrow(Profile.getProfile("AF-240"));
    expect(Profile.supports(display, "barcodeA")).toBe(false);
  });

  it("returns column counts with font and profile fallbacks", () => {
    const ct = Option.getOrThrow(Profile.getProfile("CT-S651"));
    expect(Profile.columnsFor(ct)).toBe(48);
    expect(Profile.columnsFor(ct, "0")).toBe(48);
    expect(Profile.columnsFor(ct, "1")).toBe(64);
    expect(Profile.columnsFor(ct, "2")).toBe(72);
    expect(Profile.columnsFor(ct, "missing")).toBe(48);

    const alternateOnly: Profile.Profile = {
      ...Profile.defaultProfile,
      fonts: { "1": { columns: 56 } },
    };

    expect(Profile.columnsFor(alternateOnly)).toBe(56);

    const fontless: Profile.Profile = { ...Profile.defaultProfile, fonts: {} };

    expect(Profile.columnsFor(fontless, "0")).toBe(42);
  });

  it("converts media values and omits unknown dimensions", () => {
    const ct = Option.getOrThrow(Profile.getProfile("CT-S651"));
    expect(ct.media.dpi).toBe(203);
    expect(ct.media.width?.mm).toBe(80);
    expect(ct.media.width?.pixels).toBe(640);
    expect(Option.getOrThrow(Profile.imageWidthPixels(ct))).toBe(640);
    expect(ct.colors).toEqual({ "0": "black", "1": "red" });

    const star = Option.getOrThrow(Profile.getProfile("SP2000"));
    expect(star.media.dpi).toBe(85);
    expect(star.media.width).toBeUndefined();
    expect(Option.isNone(Profile.imageWidthPixels(star))).toBe(true);

    const tup = Option.getOrThrow(Profile.getProfile("TUP500"));
    expect(tup.media.dpi).toBe(203);
    expect(tup.media.width).toEqual({ mm: 80 });
    expect(Option.isNone(Profile.imageWidthPixels(tup))).toBe(true);

    expect(Profile.defaultProfile.media).toEqual({});
    expect(Option.isNone(Profile.imageWidthPixels(Profile.defaultProfile))).toBe(true);
  });

  it("keeps profile names and features exhaustive across the registry", () => {
    const featureNames: ReadonlyArray<Profile.ProfileFeature> = [
      "barcodeA",
      "barcodeB",
      "bitImageColumn",
      "bitImageRaster",
      "graphics",
      "highDensity",
      "paperFullCut",
      "paperPartCut",
      "pdf417Code",
      "pulseBel",
      "pulseStandard",
      "qrCode",
      "starCommands",
    ];

    for (const name of Profile.profileNames) {
      const profile = Profile.profiles[name];

      for (const feature of featureNames) {
        expect(Record.has(profile?.features ?? {}, feature)).toBe(true);
      }
    }
  });
});
