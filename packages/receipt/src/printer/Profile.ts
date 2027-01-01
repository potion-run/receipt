import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { defaultProfileData, profileData } from "./ProfileData.ts";

export type ProfileName = string;

export const ProfileFeatureSchema = Schema.Literals([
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
]);

export type ProfileFeature = typeof ProfileFeatureSchema.Type;

export interface ProfileFont {
  readonly name?: string;
  readonly columns: number;
}

export interface ProfileMedia {
  readonly dpi?: number;
  readonly width?: {
    readonly mm?: number;
    readonly pixels?: number;
  };
}

export interface Profile {
  readonly name: string;
  readonly vendor: string;
  readonly features: Readonly<Record<ProfileFeature, boolean>>;
  readonly fonts: Readonly<Record<string, ProfileFont>>;
  readonly media: ProfileMedia;
  readonly colors: Readonly<Record<string, string>>;
}

const ProfileFontSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  columns: Schema.Finite,
});

const ProfileMediaSchema = Schema.Struct({
  dpi: Schema.optionalKey(Schema.Finite),
  width: Schema.optionalKey(
    Schema.Struct({
      mm: Schema.optionalKey(Schema.Finite),
      pixels: Schema.optionalKey(Schema.Finite),
    }),
  ),
});

const ProfileFeaturesSchema = Schema.Struct({
  barcodeA: Schema.Boolean,
  barcodeB: Schema.Boolean,
  bitImageColumn: Schema.Boolean,
  bitImageRaster: Schema.Boolean,
  graphics: Schema.Boolean,
  highDensity: Schema.Boolean,
  paperFullCut: Schema.Boolean,
  paperPartCut: Schema.Boolean,
  pdf417Code: Schema.Boolean,
  pulseBel: Schema.Boolean,
  pulseStandard: Schema.Boolean,
  qrCode: Schema.Boolean,
  starCommands: Schema.Boolean,
});

export const ProfileSchema: Schema.Codec<Profile> = Schema.Struct({
  name: Schema.String,
  vendor: Schema.String,
  features: ProfileFeaturesSchema,
  fonts: Schema.Record(Schema.String, ProfileFontSchema),
  media: ProfileMediaSchema,
  colors: Schema.Record(Schema.String, Schema.String),
});

export const profiles: Readonly<Record<string, Profile>> = profileData;

export const profileNames: ReadonlyArray<string> = Record.keys(profiles);

export const defaultProfile: Profile = defaultProfileData;

export const getProfile = (name: ProfileName = "default"): Option.Option<Profile> =>
  Record.get(profiles, name);

export const resolveProfile = (profile?: ProfileName | Profile): Option.Option<Profile> => {
  if (profile === undefined) {
    return getProfile();
  }

  if (Predicate.isString(profile)) {
    return getProfile(profile);
  }

  return Option.some(profile);
};

export const supports = (profile: Profile, feature: ProfileFeature): boolean =>
  profile.features[feature] ?? false;

export const columnsFor = (profile: Profile, font: string = "0"): number => {
  const requested = Record.get(profile.fonts, font);

  if (Option.isSome(requested)) {
    return requested.value.columns;
  }

  const first = Array.head(Record.values(profile.fonts));

  return Option.getOrElse(
    Option.map(first, (entry) => entry.columns),
    () => 42,
  );
};

export const imageWidthPixels = (profile: Profile): Option.Option<number> =>
  Option.fromUndefinedOr(profile.media.width?.pixels);
