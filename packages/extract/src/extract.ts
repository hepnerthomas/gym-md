import Anthropic from '@anthropic-ai/sdk';
import { costUsd } from './pricing.ts';
import { PROMPT_VERSION, SYSTEM_PROMPT, USER_INSTRUCTION, frameLabel } from './prompt.ts';
import { reconcile } from './reconcile.ts';
import { BATCH_RESULT_SCHEMA, parseBatchResult } from './schema.ts';
import type { DraftItem, ExtractionResult, FrameResult, Photo } from './types.ts';

export const DEFAULT_MODEL = 'claude-opus-5-5';
/** The PRD's batch size: one model call per 8 frames. */
export const BATCH_SIZE = 8;

/** The one SDK call the pipeline makes; tests pass a stand-in. */
export type CreateMessage = (
  params: Anthropic.MessageCreateParamsNonStreaming,
) => Promise<Pick<Anthropic.Message, 'content' | 'stop_reason' | 'usage'>>;

export interface ExtractOptions {
  create: CreateMessage;
  /** Defaults to EXTRACTION_MODEL, then DEFAULT_MODEL. The model name lives in config, not code. */
  model?: string;
}

/** A client that reads ANTHROPIC_API_KEY (or another configured credential) from the environment. */
export function anthropicCreateMessage(): CreateMessage {
  const client = new Anthropic();
  return (params) => client.messages.create(params);
}

function imageBlock(photo: Photo): Anthropic.ImageBlockParam {
  return photo.kind === 'url'
    ? { type: 'image', source: { type: 'url', url: photo.url } }
    : { type: 'image', source: { type: 'base64', media_type: photo.mediaType, data: photo.base64 } };
}

interface BatchOutcome {
  frames: FrameResult[] | null;
  tokensIn: number;
  tokensOut: number;
  /** Set when the batch failed: what went wrong on the last attempt. */
  problem?: string;
}

async function runBatch(
  create: CreateMessage,
  model: string,
  photos: Photo[],
  firstIndex: number,
): Promise<BatchOutcome> {
  const indexes = photos.map((_, i) => firstIndex + i);
  const content: Anthropic.ContentBlockParam[] = [];
  photos.forEach((photo, i) => {
    content.push({ type: 'text', text: frameLabel(firstIndex + i) }, imageBlock(photo));
  });
  content.push({ type: 'text', text: USER_INSTRUCTION });

  let tokensIn = 0;
  let tokensOut = 0;
  let problem = 'no answer';
  // One retry on an unusable answer, then the batch's frames count as failed.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await create({
        model,
        max_tokens: 16000,
        system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content }],
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: BATCH_RESULT_SCHEMA } },
      });
      const { usage } = response;
      tokensIn += usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
      tokensOut += usage.output_tokens;
      if (response.stop_reason !== 'end_turn') {
        problem = `the model stopped with "${response.stop_reason}"`; // refusal or a cut-off answer
        continue;
      }
      const text = response.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
      const frames = parseBatchResult(text, indexes);
      if (frames) return { frames, tokensIn, tokensOut };
      problem = 'the answer was not in the expected format';
    } catch (error) {
      // A bad or missing key will not get better on retry, and the caller needs to know.
      if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
        throw error;
      }
      const status = error instanceof Anthropic.APIError && error.status ? `HTTP ${error.status}: ` : '';
      problem = `${status}${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
      // The request itself is wrong (or the account cannot pay): asking again changes nothing.
      if (error instanceof Anthropic.BadRequestError) break;
    }
  }
  return { frames: null, tokensIn, tokensOut, problem };
}

/** Frames in, a draft inventory out. Photos are only ever held in memory. */
export async function extractInventory(photos: Photo[], options: ExtractOptions): Promise<ExtractionResult> {
  const model = options.model ?? process.env.EXTRACTION_MODEL ?? DEFAULT_MODEL;
  const batches: { photos: Photo[]; firstIndex: number }[] = [];
  for (let i = 0; i < photos.length; i += BATCH_SIZE) {
    batches.push({ photos: photos.slice(i, i + BATCH_SIZE), firstIndex: i });
  }

  const outcomes = await Promise.all(
    batches.map((batch) => runBatch(options.create, model, batch.photos, batch.firstIndex)),
  );

  const frames: FrameResult[] = [];
  let framesFailed = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  const problems = new Set<string>();
  outcomes.forEach((outcome, i) => {
    tokensIn += outcome.tokensIn;
    tokensOut += outcome.tokensOut;
    if (outcome.frames) frames.push(...outcome.frames);
    else {
      framesFailed += batches[i]?.photos.length ?? 0;
      if (outcome.problem) problems.add(outcome.problem);
    }
  });

  return {
    ...reconcile(frames),
    problems: [...problems],
    usage: {
      model,
      promptVersion: PROMPT_VERSION,
      framesSent: photos.length,
      framesFailed,
      tokensIn,
      tokensOut,
      costUsd: costUsd(model, tokensIn, tokensOut),
    },
  };
}

/**
 * The bootstrap rule for photos nobody took on purpose (public listing
 * photos): they establish presence only, so confidence is capped at 0.6 and
 * every count falls back to 1.
 */
export function presenceOnly(items: DraftItem[]): DraftItem[] {
  return items.map((item) => ({ ...item, count: 1, confidence: Math.min(item.confidence, 0.6) }));
}
