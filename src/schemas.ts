import './zod-config';
import * as z from 'zod';

export const videoIdSchema = z.string().regex(/^[1-9]\d{0,29}$/);
const timestampSchema = z.int().min(946684800).lt(4102444800);
const optionalField = <T extends z.ZodType>(schema: T) =>
  schema.optional().catch(undefined);

const count = z.int().nonnegative();
export const metricsSchema = z.object({
  duration: z.number().positive().max(86400).optional(),
  likes: count.optional(),
  reactions: count.optional(),
  views: count.optional(),
  comments: count.optional(),
});
export type Metrics = z.infer<typeof metricsSchema>;

const reelFieldsSchema = metricsSchema.extend({
  videoId: videoIdSchema,
  publishTime: timestampSchema.optional(),
  dateUnavailable: z.literal(true).optional(),
  aiGenerated: z.boolean().optional(),
});
export type ReelRecord = z.infer<typeof reelFieldsSchema>;

export const reelRecordSchema = reelFieldsSchema
  .refine(
    (record) =>
      record.publishTime !== undefined ||
      record.dateUnavailable ||
      record.aiGenerated !== undefined ||
      record.duration !== undefined ||
      record.likes !== undefined ||
      record.reactions !== undefined ||
      record.views !== undefined ||
      record.comments !== undefined,
  )
  .transform(({ dateUnavailable, ...record }): ReelRecord =>
    record.publishTime === undefined && dateUnavailable
      ? { ...record, dateUnavailable }
      : record,
  );

const counter = z.object({ count: optionalField(count) });
const feedback = z.object({
  total_comment_count: optionalField(count),
  comment_count: optionalField(count),
  like_count: optionalField(count),
  likers: optionalField(counter),
  unified_reactors: optionalField(counter),
  video_view_count: optionalField(count),
});
const identitySchema = z.object({
  playable_duration_in_ms: optionalField(z.number().positive().max(86400000)),
  length_in_second: optionalField(metricsSchema.shape.duration),
  video_view_count: optionalField(count),
  view_count: optionalField(count),
  like_count: optionalField(count),
  feedback: optionalField(feedback),
  __typename: optionalField(z.string()),
  video_id: optionalField(videoIdSchema),
  id: optionalField(videoIdSchema),
  shareable_url: optionalField(z.string()),
  url: optionalField(z.string()),
  owner: optionalField(z.object({ id: optionalField(videoIdSchema) })),
});
const attachmentSchema = z.object({ media: optionalField(identitySchema) }).catch({});

const reelAction = optionalField(
  z.object({
    story: optionalField(z.object({ feedback: optionalField(feedback) })),
  }),
);

export const storySchema = identitySchema.extend({
  tracking: optionalField(z.string()),
  fb_reel_react_button: reelAction,
  fb_reel_comment_button: reelAction,
  video: optionalField(identitySchema),
  media: optionalField(identitySchema),
  attachments: optionalField(
    z
      .custom<unknown[]>(Array.isArray)
      .transform((items) => items.slice(0, 16))
      .pipe(z.array(attachmentSchema)),
  ),
  ai_generated_detected_info: optionalField(
    z.object({
      was_detected_as_ai_generated: optionalField(z.boolean()),
    }),
  ),
});
export type FacebookStory = z.infer<typeof storySchema>;

const insightSchema = z
  .object({
    post_context: optionalField(
      z.object({
        publish_time: optionalField(timestampSchema.nullable()),
      }),
    ),
  })
  .catch({});

export const trackingSchema = z
  .string()
  .refine((text) => text.length <= 65_536)
  .transform((text): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  })
  .pipe(z.object({ page_insights: z.record(z.string(), insightSchema) }));

const envelopeSchema = z.object({
  hasNext: optionalField(z.boolean()),
  extensions: optionalField(z.object({ is_final: optionalField(z.boolean()) })),
  errors: optionalField(z.array(z.unknown())),
});

export function readEnvelope(value: unknown) {
  const envelope = envelopeSchema.safeParse(value).data;
  return {
    pending: envelope?.hasNext === true || envelope?.extensions?.is_final === false,
    complete: envelope?.hasNext === false || envelope?.extensions?.is_final === true,
    failed: Boolean(envelope?.errors?.length),
  };
}

// Keep object identities intact so cyclic input cannot bypass traversal limits.
export const containerSchema = z
  .custom<object | null>((value) => value !== null && typeof value === 'object')
  .catch(null);
