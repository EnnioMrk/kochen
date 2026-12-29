import { z } from "zod";

/** Every API answer uses one envelope. */
export const OkEnvelope = <T extends z.ZodTypeAny>(data: T) =>
  z.object({ ok: z.literal(true), data });
export const ErrorEnvelope = z.object({
  ok: z.literal(false),
  error: z.string(),
  code: z.string(),
});
export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code: string };

/** Stable error codes. The UI maps each code to German text. */
export const ERROR_CODES = [
  "unauthenticated",
  "not_member",
  "forbidden",
  "not_found",
  "validation_failed",
  "limit_exceeded",
  "ai_unavailable",
  "rate_limited",
  "busy",
  "extraction_failed",
  "conflict",
  "internal",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const Role = z.enum(["member", "admin", "owner"]);
export type Role = z.infer<typeof Role>;

/** Platforms that block the server without a login. */
export const PLATFORMS = ["youtube", "instagram", "tiktok"] as const;
export const PlatformName = z.enum(PLATFORMS);
export type PlatformName = z.infer<typeof PlatformName>;

/** What the admin sees. Secrets never leave the server. */
export const PlatformCredential = z.object({
  platform: PlatformName,
  username: z.string().nullable(),
  hasPassword: z.boolean(),
  hasCookies: z.boolean(),
  updatedAt: z.string(),
  updatedByName: z.string().nullable(),
});
export type PlatformCredential = z.infer<typeof PlatformCredential>;

/** Omitted field keeps the stored value. Empty string or null clears it. */
export const PlatformCredentialInput = z.object({
  username: z.string().max(200).nullable().optional(),
  password: z.string().max(500).nullable().optional(),
  cookies: z.string().max(200_000).nullable().optional(),
});
export type PlatformCredentialInput = z.infer<typeof PlatformCredentialInput>;

/** One answer from the login test the worker runs. */
export const PlatformTestResult = z.object({
  ok: z.boolean(),
  message: z.string(),
  title: z.string().nullable().optional(),
});
export type PlatformTestResult = z.infer<typeof PlatformTestResult>;

export const PlatformTestStatus = z.object({
  jobId: z.string(),
  state: z.string(),
  running: z.boolean(),
  result: PlatformTestResult.nullable(),
  message: z.string().nullable(),
});
export type PlatformTestStatus = z.infer<typeof PlatformTestStatus>;

/** One row of the operator log: an error or warning of the server or worker. */
export const LogEntry = z.object({
  id: z.number(),
  createdAt: z.string(),
  level: z.string(),
  source: z.string(),
  code: z.string().nullable(),
  ref: z.string().nullable(),
  message: z.string(),
  path: z.string().nullable(),
  method: z.string().nullable(),
  jobId: z.string().nullable(),
  /** Current state of the job, when the log row belongs to one. */
  jobState: z.string().nullable(),
  userName: z.string().nullable(),
  detail: z.unknown().nullable(),
});
export type LogEntry = z.infer<typeof LogEntry>;

export const LogPage = z.object({
  items: z.array(LogEntry),
  /** The id to send as `before` for the next older page. */
  nextCursor: z.number().nullable(),
});
export type LogPage = z.infer<typeof LogPage>;

export const Visibility = z.enum(["private", "friends", "members"]);
export type Visibility = z.infer<typeof Visibility>;

const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** The four decisions that generate a whole palette. */
export const ThemeColors = z.object({
  paper: HexColor,
  ink: HexColor,
  brand: HexColor,
  sage: HexColor,
});
export type ThemeColors = z.infer<typeof ThemeColors>;

export const ThemeChoice = z
  .object({
    preset: z.enum(["paprika", "salbei", "leinen", "safran", "espresso", "custom"]),
    colors: ThemeColors.optional(),
    name: z.string().trim().min(1).max(40).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.preset === "custom" && !value.colors) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "custom needs four colours", path: ["colors"] });
    }
  });
export type ThemeChoice = z.infer<typeof ThemeChoice>;

export const User = z.object({
  id: z.string().uuid(),
  platformSub: z.string(),
  email: z.string().nullable(),
  name: z.string(),
  role: Role,
  avatarUrl: z.string().nullable().optional(),
  friendListVisible: z.boolean().default(true),
  cookingView: z.enum(["steps", "overview"]).default("steps"),
  createdAt: z.string(),
  deletedAt: z.string().nullable(),
});
export type User = z.infer<typeof User>;

export const PublicUser = User.pick({
  id: true,
  name: true,
  avatarUrl: true,
  deletedAt: true,
});
export type PublicUser = z.infer<typeof PublicUser>;

/** Relationship between the viewer and a search result. */
export const PersonRelation = z.enum(["friend", "pending", "none"]);
export type PersonRelation = z.infer<typeof PersonRelation>;

export const PersonSearchResult = PublicUser.extend({ relation: PersonRelation });
export type PersonSearchResult = z.infer<typeof PersonSearchResult>;

export const PersonSearchResponse = z.object({ people: z.array(PersonSearchResult) });
export type PersonSearchResponse = z.infer<typeof PersonSearchResponse>;

/** One account in the admin people list. Admins may see the email. */
export const AdminPerson = z.object({
  id: z.string().uuid(),
  name: z.string(),
  email: z.string().nullable(),
  role: Role,
  avatarUrl: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminPerson = z.infer<typeof AdminPerson>;

export const AdminPeoplePage = z.object({
  items: z.array(AdminPerson),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
  nextOffset: z.number().int().nullable(),
});
export type AdminPeoplePage = z.infer<typeof AdminPeoplePage>;

/** Units are rows in a table, but the keys are a closed contract. */
export const UnitKey = z.enum([
  "g",
  "kg",
  "ml",
  "l",
  "tl",
  "el",
  "stueck",
  "prise",
  "bund",
  "dose",
  "packung",
  "zehe",
  "scheibe",
  "tasse",
  "min",
]);
export type UnitKey = z.infer<typeof UnitKey>;

export const Ingredient = z.object({
  id: z.string().optional(),
  position: z.number().int().nonnegative(),
  amount: z.number().positive().nullable(),
  unit: UnitKey.nullable(),
  unitLabel: z.string().nullable().optional(),
  name: z.string().min(1).max(200),
  note: z.string().max(300).nullable().optional(),
  lineageKey: z.string().optional(),
});
export type Ingredient = z.infer<typeof Ingredient>;

export const RecipeStep = z.object({
  id: z.string().optional(),
  position: z.number().int().nonnegative(),
  text: z.string().min(1).max(4000),
  durationS: z.number().int().positive().nullable().optional(),
  lineageKey: z.string().optional(),
});
export type RecipeStep = z.infer<typeof RecipeStep>;

export const RecipeImage = z.object({
  id: z.string().optional(),
  url: z.string(),
  /** Smaller copy for a grid tile. The full image opens in the lightbox. */
  thumbUrl: z.string().optional(),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  kind: z.enum(["cover", "step", "original"]).default("cover"),
  position: z.number().int().nonnegative().default(0),
});
export type RecipeImage = z.infer<typeof RecipeImage>;

export const SourceType = z.enum(["manual", "photo", "link", "video", "text", "pdf"]);
export type SourceType = z.infer<typeof SourceType>;

export const RecipeInput = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(4000).nullable().optional(),
  servings: z.number().int().min(1).max(100),
  /** Upper bound when the yield is a range ("6–8"). Null means one number. */
  servingsMax: z.number().int().min(1).max(100).nullable().optional(),
  /** Free text such as "180 °C Ober-/Unterhitze". */
  bakingTemperature: z.string().max(80).nullable().optional(),
  /** Free text such as "35 Min." or "30–40 Min.". */
  bakingTime: z.string().max(80).nullable().optional(),
  ingredients: z.array(Ingredient.omit({ id: true })).min(0),
  steps: z.array(RecipeStep.omit({ id: true })).min(0),
  sourceType: SourceType.default("manual"),
  sourceUrl: z.string().url().nullable().optional(),
  rawText: z.string().max(200_000).nullable().optional(),
  transcript: z.string().max(200_000).nullable().optional(),
  originalLang: z.string().max(16).nullable().optional(),
  visibility: Visibility.default("members"),
  tagNames: z.array(z.string().max(60)).max(30).default([]),
  /** How well each tag fits this recipe, keyed by the name in tagNames. */
  tagWeights: z.record(z.number().min(0).max(1)).default({}),
  /** The genus of each tag, keyed by the name in tagNames. */
  tagGenera: z.record(z.string().max(40)).default({}),
  /** Tags the model found but is not sure about. The member may add them. */
  tagSuggestions: z
    .array(
      z.object({
        name: z.string().max(60),
        /** A theme name, or a tag group the member typed. */
        theme: z.string().max(40).nullable().default(null),
        confidence: z.number().min(0).max(1).default(0),
      }),
    )
    .max(60)
    .default([]),
});
export type RecipeInput = z.infer<typeof RecipeInput>;

export const RecipeSummary = z.object({
  id: z.string().uuid(),
  title: z.string(),
  description: z.string().nullable(),
  servings: z.number().int(),
  /** Upper bound of a yield range. Null means one number. */
  servingsMax: z.number().int().nullable().default(null),
  owner: PublicUser,
  coverUrl: z.string().nullable(),
  /** The full cover for the lightbox. Absent on a summary. */
  coverFullUrl: z.string().nullable().optional(),
  tags: z.array(z.string()),
  /** How well each tag fits, keyed by the tag slug. Missing means certain. */
  tagWeights: z.record(z.number()).default({}),
  /** The theme of each tag, keyed by the tag slug. */
  tagGenera: z.record(z.string()).default({}),
  visibility: Visibility,
  parentId: z.string().uuid().nullable(),
  rootId: z.string().uuid(),
  depth: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
  myRating: z.number().nullable().optional(),
  avgRating: z.number().nullable().optional(),
  ratingCount: z.number().int().optional(),
  cookedByMe: z.boolean().optional(),
  /** True when the viewer marked this recipe as a favorite. */
  favorited: z.boolean().optional(),
  /** True when a friend of the viewer created a variation of this recipe. */
  variedByFriends: z.array(PublicUser).optional(),
});
export type RecipeSummary = z.infer<typeof RecipeSummary>;

export const RecipeDetail = RecipeSummary.extend({
  ingredients: z.array(Ingredient),
  steps: z.array(RecipeStep),
  images: z.array(RecipeImage),
  bakingTemperature: z.string().nullable(),
  bakingTime: z.string().nullable(),
  sourceType: SourceType,
  sourceUrl: z.string().nullable(),
  /** The long source text is not part of the detail. Read it on demand. */
  hasRawText: z.boolean(),
  hasTranscript: z.boolean(),
  originalLang: z.string().nullable(),
  forkedAt: z.string().nullable(),
  predecessorChanged: z.boolean().optional(),
  myCookStatus: z
    .object({
      state: z.enum(["untested", "cooked"]),
      count: z.number().int(),
      lastCookedAt: z.string().nullable(),
    })
    .optional(),
  canEdit: z.boolean(),
  canComment: z.boolean(),
  /** The viewer may cook, rate and fork this recipe. */
  canCook: z.boolean(),
  canRate: z.boolean(),
  canFork: z.boolean(),
  /** The viewer owns the recipe and may create a private link. */
  canShare: z.boolean(),
});
export type RecipeDetail = z.infer<typeof RecipeDetail>;

/** The long source text of a recipe. It is loaded only when the reader opens it. */
export const RecipeSourceText = z.object({
  rawText: z.string().nullable(),
  transcript: z.string().nullable(),
});
export type RecipeSourceText = z.infer<typeof RecipeSourceText>;

/** A small recipe row for a picker. It carries no cover and no long text. */
export const RecipePickerItem = z.object({
  id: z.string().uuid(),
  title: z.string(),
  ownerName: z.string(),
  servings: z.number().int(),
  servingsMax: z.number().int().nullable(),
  tags: z.array(z.string()),
});
export type RecipePickerItem = z.infer<typeof RecipePickerItem>;

export const RecipeListQuery = z.object({
  scope: z.enum(["mine", "friends", "all", "variations", "favorites"]).default("mine"),
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(100).default(30),
});
export type RecipeListQuery = z.infer<typeof RecipeListQuery>;

/** Ratings and cook state. */
export const STAR_VALUES = [
  0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5,
] as const;
export const Stars = z.union([
  z.literal(0.5),
  z.literal(1),
  z.literal(1.5),
  z.literal(2),
  z.literal(2.5),
  z.literal(3),
  z.literal(3.5),
  z.literal(4),
  z.literal(4.5),
  z.literal(5),
]);
export type Stars = z.infer<typeof Stars>;

export const CookStatus = z.object({
  recipeId: z.string().uuid(),
  userId: z.string().uuid(),
  state: z.enum(["untested", "cooked"]),
  count: z.number().int(),
  lastCookedAt: z.string().nullable(),
});
export type CookStatus = z.infer<typeof CookStatus>;

export const RateInput = z.object({ stars: Stars });

/** Variations. */
export const ForkInput = z.object({
  title: z.string().min(1).max(200).optional(),
  servings: z.number().int().min(1).max(100).optional(),
  servingsMax: z.number().int().min(1).max(100).nullable().optional(),
  ingredients: z.array(Ingredient.omit({ id: true, lineageKey: true })).optional(),
  steps: z.array(RecipeStep.omit({ id: true, lineageKey: true })).optional(),
});
export type ForkInput = z.infer<typeof ForkInput>;

export const DiffEntry = z.object({
  kind: z.enum(["same", "changed", "added", "removed", "moved"]),
  lineageKey: z.string(),
  positionA: z.number().int().nullable(),
  positionB: z.number().int().nullable(),
  a: z.record(z.string(), z.unknown()).nullable(),
  b: z.record(z.string(), z.unknown()).nullable(),
  fields: z.array(z.string()),
});
export type DiffEntry = z.infer<typeof DiffEntry>;

export const RecipeDiff = z.object({
  predecessorId: z.string().uuid(),
  variationId: z.string().uuid(),
  predecessorChanged: z.boolean(),
  ingredients: z.array(DiffEntry),
  steps: z.array(DiffEntry),
});
export type RecipeDiff = z.infer<typeof RecipeDiff>;

/** Social. */
export const CommentInput = z.object({
  body: z.string().min(1).max(4000),
  parentId: z.string().uuid().nullable().optional(),
});
export const Comment = z.object({
  id: z.string().uuid(),
  recipeId: z.string().uuid(),
  author: PublicUser,
  parentId: z.string().uuid().nullable(),
  body: z.string(),
  createdAt: z.string(),
  deletedAt: z.string().nullable(),
  replies: z.array(z.lazy((): z.ZodTypeAny => Comment)).optional(),
});
export type Comment = z.infer<typeof Comment>;

export const FriendRequestInput = z.object({
  token: z.string().min(10),
});
export const FriendRequest = z.object({
  id: z.string().uuid(),
  from: PublicUser,
  to: PublicUser,
  status: z.enum(["pending", "accepted", "denied"]),
  createdAt: z.string(),
});
export type FriendRequest = z.infer<typeof FriendRequest>;

export const Profile = z.object({
  user: PublicUser,
  isFriend: z.boolean(),
  friendListVisible: z.boolean(),
  friendRequest: z
    .object({
      id: z.string(),
      direction: z.enum(["incoming", "outgoing"]),
    })
    .nullable()
    .optional(),
  friends: z.array(PublicUser).optional(),
  recipes: z.array(RecipeSummary),
  variations: z.array(RecipeSummary),
});
export type Profile = z.infer<typeof Profile>;

/**
 * The admin person view. It carries the admin-only fields (email, role) and
 * the full profile, including private recipes and the friend list.
 */
export const AdminPersonProfile = z.object({
  person: AdminPerson,
  profile: Profile,
});
export type AdminPersonProfile = z.infer<typeof AdminPersonProfile>;

export type PrivateLink = z.infer<typeof PrivateLinkSchema>;

const PrivateLinkSchema = z.object({
  id: z.string().uuid(),
  url: z.string(),
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
});

/** Tags. */
export const Tag = z.object({ slug: z.string(), label: z.string(), usage: z.number().int() });
export type Tag = z.infer<typeof Tag>;

export const TagSuggestion = z.object({
  existing: z.array(Tag),
  newTags: z.array(z.string()),
});

/** AI. */
export const AiQuestion = z.object({
  question: z.string().min(1).max(2000),
  recipeId: z.string().uuid().optional(),
});
export const AiAnswer = z.object({
  answer: z.string(),
  provider: z.string(),
  kind: z.enum(["answer", "substitution", "amount", "success", "missing_ingredient"]),
});

/** One way a wish can be satisfied: a tag, a food or a word. */
export const FilterMatch = z
  .object({
    tag: z.string().max(60).optional(),
    ingredient: z.string().min(2).max(40).optional(),
    text: z.string().min(2).max(60).optional(),
  })
  .strict()
  // An empty leaf matches nothing, and a "not" around it would match the whole
  // library. A leaf must name one place a word can sit.
  .refine(
    (leaf) => Boolean(leaf.tag || leaf.ingredient || leaf.text),
    "ein Blatt braucht tag, ingredient oder text",
  );
export type FilterMatch = z.infer<typeof FilterMatch>;

/**
 * A filter as a tree. The model chooses and, or and not and nests them as deep
 * as the wish needs. A leaf names one place a word can sit.
 */
export type FilterNode = FilterMatch | { and: FilterNode[] } | { or: FilterNode[] } | { not: FilterNode };

export const FilterNode: z.ZodType<FilterNode> = z.lazy(() =>
  z.union([
    z.object({ and: z.array(FilterNode).min(1).max(12) }).strict(),
    z.object({ or: z.array(FilterNode).min(1).max(12) }).strict(),
    z.object({ not: FilterNode }).strict(),
    FilterMatch,
  ]),
);

export const FilterDsl = z
  .object({
    tagsAll: z.array(z.string()).max(20).default([]),
    tagsAny: z.array(z.string()).max(20).default([]),
    tagsNone: z.array(z.string()).max(20).default([]),
    ratings: z
      .array(
        z.object({
          person: z.string(),
          min: z.number().min(0.5).max(5),
        }),
      )
      .max(10)
      .default([]),
    cookedBy: z.array(z.string()).max(10).default([]),
    /** People who never cooked this recipe. */
    neverCookedBy: z.array(z.string()).max(10).default([]),
    /** Only recipes whose last cook by the viewer is at least these days ago. */
    cookedBeforeDays: z.number().int().min(1).max(3650).nullable().default(null),
    /** People who wrote the recipe, not people who cooked it. */
    authors: z.array(z.string()).max(10).default([]),
    /** Words that must appear in an ingredient line, such as "peach" or "Pfirsich". */
    ingredients: z.array(z.string().min(2).max(40)).max(20).default([]),
    /** Foods that must not appear in an ingredient line. */
    ingredientsExclude: z.array(z.string().min(2).max(40)).max(20).default([]),
    /** Words that must appear in the title or the description, never the body. */
    text: z.array(z.string().min(2).max(60)).max(10).default([]),
    /** Only recipes whose measured minutes stay at or under this limit. */
    maxMinutes: z.number().int().min(1).max(1440).nullable().default(null),
    /** Title of a recipe to find similar dishes to. */
    similarTo: z.string().max(200).nullable().default(null),
    /** Free tree of and, or and not. Null when the flat keys say everything. */
    logic: FilterNode.nullable().default(null),
    owner: z.enum(["me", "friends", "all"]).default("all"),
    /** Only recipes the viewer marked as a favorite. */
    favorites: z.boolean().default(false),
    sort: z.enum(["rating_desc", "newest", "title"]).default("rating_desc"),
  })
  .strict();
export type FilterDsl = z.infer<typeof FilterDsl>;

export const SearchInput = z.object({
  // A blank wish is no wish. Trim first, so " " is rejected before a model call.
  query: z.string().trim().min(1).max(500),
  offset: z.number().int().min(0).max(600).default(0),
});

/** The same search without a model call: the page edits a filter directly. */
export const RefineInput = z.object({
  filter: FilterDsl,
  offset: z.number().int().min(0).max(600).default(0),
});

/** One condition whose removal would widen an empty result. */
export const RelaxOption = z.object({
  id: z.string(),
  label: z.string(),
  count: z.number().int(),
});
export type RelaxOption = z.infer<typeof RelaxOption>;

export const SearchResult = z.object({
  filter: FilterDsl,
  recipes: z.array(RecipeSummary),
  /** How close each recipe is to the named one, keyed by recipe id. */
  similarity: z.record(z.number()).default({}),
  /** How well each result matches the wish, 0 to 1, keyed by recipe id. */
  confidence: z.record(z.number()).default({}),
  /** The tags and ingredients a result shares with the named recipe. */
  shared: z.record(z.array(z.string())).default({}),
  /** Plain sentences about what the search had to leave out. */
  notes: z.array(z.string()).max(6).default([]),
  /** How many recipes the filter matches, not only this page. */
  total: z.number().int().default(0),
  offset: z.number().int().default(0),
  hasMore: z.boolean().default(false),
  /** Ways to widen the wish, filled only when nothing matched. */
  relax: z.array(RelaxOption).default([]),
});
export type SearchResult = z.infer<typeof SearchResult>;

/** Capture. */
export const UploadKind = z.enum(["photo", "pdf", "video", "audio", "text", "link"]);
export const PresignInput = z.object({
  files: z
    .array(
      z.object({
        filename: z.string().min(1).max(255),
        contentType: z.string().min(1).max(150),
        size: z.number().int().positive(),
      }),
    )
    .min(1)
    .max(20),
  kind: UploadKind,
});
export const PresignedFile = z.object({
  key: z.string(),
  uploadUrl: z.string(),
  headers: z.record(z.string(), z.string()),
});
export const ImportInput = z.object({
  kind: UploadKind,
  text: z.string().max(200_000).optional(),
  url: z.string().url().optional(),
  keys: z.array(z.string()).max(20).default([]),
});
export type ImportInput = z.infer<typeof ImportInput>;

export const JobState = z.enum([
  "queued",
  "fetching",
  "normalizing",
  "understanding",
  "needs_review",
  "done",
  "failed",
]);
export type JobState = z.infer<typeof JobState>;

/** Wall-clock cost of each import step, written by the worker while it runs. */
export const ImportTimings = z.object({
  /** Time from job creation until a worker claimed it. */
  waitMs: z.number().nonnegative().optional(),
  /** Source download, media preparation and speech-to-text. */
  fetchMs: z.number().nonnegative().optional(),
  /** Time between the last source step and the model call. */
  normalizeMs: z.number().nonnegative().optional(),
  /** Recipe extraction, including the model call. */
  understandMs: z.number().nonnegative().optional(),
  /** Claim until the draft is ready for review. */
  totalMs: z.number().nonnegative().optional(),
  /** Measured cost per named step, for the average of the next import. */
  steps: z.record(z.string(), z.number().nonnegative()).optional(),
  /** Detail spans such as the model call or the cache write. */
  spans: z.record(z.string(), z.number().nonnegative()).optional(),
});
export type ImportTimings = z.infer<typeof ImportTimings>;

/** Median step times from this member's finished imports of the same kind. */
export const ImportEstimate = z.object({
  waitMs: z.number().nonnegative().nullable(),
  fetchMs: z.number().nonnegative().nullable(),
  normalizeMs: z.number().nonnegative().nullable(),
  understandMs: z.number().nonnegative().nullable(),
  sampleSize: z.number().int().nonnegative(),
});
export type ImportEstimate = z.infer<typeof ImportEstimate>;

export const ImportStepStatus = z.enum(["pending", "current", "done", "skipped"]);
export type ImportStepStatus = z.infer<typeof ImportStepStatus>;

/** Where an import comes from. The pipeline, the steps and the speed differ. */
export const ImportSource = z.enum([
  "instagram",
  "tiktok",
  "youtube",
  "website",
  "video-url",
  "video-file",
  "photo",
  "pdf",
  "audio",
  "text",
]);
export type ImportSource = z.infer<typeof ImportSource>;

/** One named step of an import, with this run and the average of past runs. */
export const ImportStep = z.object({
  id: z.string(),
  status: ImportStepStatus,
  /** Measured time of this run, null while the step runs or has not started. */
  ms: z.number().nonnegative().nullable(),
  /** Average time of this step in the member's finished imports of this kind. */
  averageMs: z.number().nonnegative().nullable(),
});
export type ImportStep = z.infer<typeof ImportStep>;

export const ImportJob = z.object({
  id: z.string().uuid(),
  kind: UploadKind,
  state: JobState,
  position: z.number().int().nullable(),
  /** Worker hint, 0..100. The UI renders its own smooth value around it. */
  progress: z.number().int().min(0).max(100).default(0),
  timings: ImportTimings.nullable().default(null),
  estimate: ImportEstimate.nullable().default(null),
  /** The steps of this import, in order, with measured and average times. */
  steps: z.array(ImportStep).default([]),
  /** Source of the import: Instagram, TikTok, YouTube, website, file kinds. */
  source: ImportSource.default("website"),
  /** Server time when the current step started, or null. */
  stepStartedAt: z.string().nullable().default(null),
  /** Server clock at response time, so the client can time the running step. */
  serverNow: z.string().default(() => new Date().toISOString()),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  draft: RecipeInput.nullable(),
  draftMeta: z
    .object({
      warnings: z.array(z.string()).default([]),
      asksForScreenshot: z.boolean().default(false),
      sourceLang: z.string().nullable(),
      /** True when no source value existed and the import estimated the servings. */
      servingsEstimated: z.boolean().default(false),
      /** What the worker actually read: caption, subtitles, audio, frames, website. */
      signals: z.array(z.string()).default([]),
      /** The social caption was too thin to stand alone. */
      captionWeak: z.boolean().default(false),
    })
    .nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ImportJob = z.infer<typeof ImportJob>;

export const Limits = z.object({
  maxVideoMinutes: z.number().positive(),
  maxAudioMinutes: z.number().positive(),
  maxPhotos: z.number().int().positive(),
  maxPhotoMb: z.number().positive(),
  maxTotalMb: z.number().positive(),
  maxPdfPages: z.number().int().positive(),
});
export type Limits = z.infer<typeof Limits>;
export const DEFAULT_LIMITS: Limits = {
  maxVideoMinutes: 20,
  maxAudioMinutes: 20,
  maxPhotos: 10,
  maxPhotoMb: 50,
  maxTotalMb: 50,
  maxPdfPages: 10,
};

/** Longest edge of a stored photo. The server downscales every upload to it. */
export const PHOTO_DISPLAY_EDGE = 1920;

/**
 * Pixel guard for decoding a camera photo before the downscale. The limit sits
 * far above any phone sensor; it only stops a decompression bomb.
 */
export const PHOTO_MAX_INPUT_PIXELS = 250_000_000;

/** Shopping list. */
export const ShoppingInput = z.object({
  items: z
    .array(
      z.object({
        recipeId: z.string().uuid(),
        servings: z.number().int().min(1).max(100),
      }),
    )
    .min(1)
    .max(30),
});
export const ShoppingItem = z.object({
  key: z.string(),
  name: z.string(),
  amount: z.number().nullable(),
  unit: UnitKey.nullable(),
  unitLabel: z.string().nullable(),
  sources: z.array(z.string()),
});
export const ShoppingList = z.object({
  items: z.array(ShoppingItem),
  warnings: z.array(z.string()),
});
export type ShoppingList = z.infer<typeof ShoppingList>;

/** Notifications. */
export const NotificationKind = z.enum([
  "comment",
  "reply",
  "friend_request",
  "friend_accepted",
  "variation",
  "timer",
  "import_ready",
  "access_invite",
]);
export const Notification = z.object({
  id: z.string().uuid(),
  kind: NotificationKind,
  payload: z.record(z.string(), z.unknown()),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});
export type Notification = z.infer<typeof Notification>;

export const TimerInput = z.object({
  stepId: z.string().min(1),
  seconds: z.number().int().positive().max(24 * 3600),
});
export const Timer = z.object({
  id: z.string().uuid(),
  stepId: z.string(),
  endsAt: z.string(),
  notifiedAt: z.string().nullable(),
});
export type Timer = z.infer<typeof Timer>;

export const PushSubscriptionInput = z.object({
  endpoint: z.string().url(),
  keys: z.object({ p256dh: z.string(), auth: z.string() }),
});
