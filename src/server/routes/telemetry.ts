/**
 * Devvit Journeys telemetry (Hono router, mounted at /api/telemetry).
 *
 * The @devvit/analytics package ships an Express telemetryRouter, which
 * cannot mount on this app's Hono server — so these routes hand-write the
 * same contract: the same five endpoints, the same request validation,
 * and the same 400/500 error shapes ({error, receipt}). The client
 * telemetry posts here exactly as it would to the Express router.
 *
 * Known limitation: the routes use the public server telemetry client
 * (telemetry.journeyProgress / endJourney), which drops the
 * `shouldNotifyClient` flag the official router's internal adapters keep.
 * Events are still recorded server-side for the Analytics dashboard and
 * the Games tab; only the instant in-webview progress effect is not
 * replicated.
 */
import { Hono } from 'hono';
import type { Context } from 'hono';
import { telemetry } from '@devvit/analytics/server/reddit';
import {
  TELEMETRY_UNSPECIFIED_RECEIPT,
  type JourneyReceipt,
  type TelemetryJourneyEndRequest,
  type TelemetryJourneyInteractionRequest,
  type TelemetryJourneyProgressRequest,
} from '@devvit/analytics/shared/reddit';

export const telemetryRouter = new Hono();

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const INVALID_RECEIPT: JourneyReceipt = {
  status: 'JOURNEY_RECEIPT_INVALID',
  message: 'Invalid: Event payload was not recorded.',
};

type ValidationResult<T> = { value: T } | { error: string };

const sendBadRequest = (c: Context, error: string): Response => {
  console.warn('Telemetry router bad request:', error);
  return c.json({ error, receipt: INVALID_RECEIPT }, 400);
};

const sendServerError = (c: Context, error: unknown): Response => {
  console.error('Telemetry router error:', error);
  // Divergence from the Express router (which answers 500 here): when the
  // analytics client is unavailable — e.g. a local stub run with no Devvit
  // runtime, where every call throws "Devvit config is not available" —
  // this router answers 200 with the UNSPECIFIED receipt instead of 500.
  // Telemetry is best-effort and must never surface as a player-facing
  // error (a 500 also logs a console error in the browser for every
  // journey event); the receipt honestly reports the event as not
  // recorded. In the real Reddit runtime the client succeeds and returns
  // real receipts.
  return c.json(
    { error: 'Internal server error', receipt: TELEMETRY_UNSPECIFIED_RECEIPT },
    200
  );
};

const toProgressRequest = (
  body: unknown
): ValidationResult<TelemetryJourneyProgressRequest> => {
  if (!isRecord(body)) {
    return { error: 'Expected a JSON object body.' };
  }
  const { journeyId, progress, action, actionDetails } = body;
  if (!isNonEmptyString(journeyId)) {
    return { error: 'journeyId is required.' };
  }
  if (!isNumber(progress)) {
    return { error: 'progress must be a number between 0 and 1.' };
  }
  if (progress < 0 || progress > 1) {
    return { error: 'progress must be between 0 and 1.' };
  }
  if (action !== undefined && !isNonEmptyString(action)) {
    return { error: 'action must be a non-empty string.' };
  }
  if (actionDetails !== undefined && !isNonEmptyString(actionDetails)) {
    return { error: 'actionDetails must be a non-empty string.' };
  }
  return {
    value: {
      journeyId,
      progress,
      ...(action !== undefined ? { action } : {}),
      ...(actionDetails !== undefined ? { actionDetails } : {}),
    },
  };
};

const toInteractionRequest = (
  body: unknown
): ValidationResult<TelemetryJourneyInteractionRequest> => {
  if (!isRecord(body)) {
    return { error: 'Expected a JSON object body.' };
  }
  const { journeyId, action, actionDetails } = body;
  if (journeyId !== undefined && typeof journeyId !== 'string') {
    return { error: 'journeyId must be a string.' };
  }
  if (!isNonEmptyString(action)) {
    return { error: 'action is required.' };
  }
  if (actionDetails !== undefined && !isNonEmptyString(actionDetails)) {
    return { error: 'actionDetails must be a non-empty string.' };
  }
  return {
    value: {
      action,
      ...(isNonEmptyString(journeyId) ? { journeyId } : {}),
      ...(actionDetails !== undefined ? { actionDetails } : {}),
    },
  };
};

const toEndRequest = (
  body: unknown
): ValidationResult<TelemetryJourneyEndRequest> => {
  if (!isRecord(body)) {
    return { error: 'Expected a JSON object body.' };
  }
  const { journeyId, complete, game } = body;
  if (!isNonEmptyString(journeyId)) {
    return { error: 'journeyId is required.' };
  }
  if (complete !== undefined && typeof complete !== 'boolean') {
    return { error: 'complete must be a boolean.' };
  }
  if (game !== undefined) {
    if (!isRecord(game)) {
      return { error: 'game must be an object.' };
    }
    if (game.win !== undefined && typeof game.win !== 'boolean') {
      return { error: 'game.win must be a boolean.' };
    }
    if (game.score !== undefined && !isNumber(game.score)) {
      return { error: 'game.score must be a number.' };
    }
  }
  const value: TelemetryJourneyEndRequest = { journeyId };
  if (complete !== undefined) {
    value.complete = complete;
  }
  if (game !== undefined && isRecord(game)) {
    value.game = {
      win: typeof game.win === 'boolean' ? game.win : false,
      score: typeof game.score === 'number' ? game.score : 0,
    };
  }
  return { value };
};

/** Parse a JSON body, or return undefined when the body is absent/invalid. */
const readBody = async (c: Context): Promise<unknown> => {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
};

telemetryRouter.post('/journey/start', async (c) => {
  try {
    const response = await telemetry.startJourney();
    if (!isNonEmptyString(response.journeyId)) {
      return sendServerError(c, new Error('Telemetry journey id missing'));
    }
    return c.json(response);
  } catch (error) {
    return sendServerError(c, error);
  }
});

telemetryRouter.post('/journey/progress', async (c) => {
  try {
    const request = toProgressRequest(await readBody(c));
    if ('error' in request) {
      return sendBadRequest(c, request.error);
    }
    const response = await telemetry.journeyProgress({
      journeyId: request.value.journeyId,
      progress: request.value.progress,
      ...(request.value.action !== undefined
        ? { action: request.value.action }
        : {}),
      ...(request.value.actionDetails !== undefined
        ? { actionDetails: request.value.actionDetails }
        : {}),
    });
    return c.json(response);
  } catch (error) {
    return sendServerError(c, error);
  }
});

telemetryRouter.post('/journey/interaction', async (c) => {
  try {
    const request = toInteractionRequest(await readBody(c));
    if ('error' in request) {
      return sendBadRequest(c, request.error);
    }
    const response = await telemetry.journeyInteraction({
      journeyId: request.value.journeyId ?? '',
      action: request.value.action,
      actionDetails: request.value.actionDetails ?? '',
    });
    return c.json(response);
  } catch (error) {
    return sendServerError(c, error);
  }
});

telemetryRouter.post('/journey/end', async (c) => {
  try {
    const request = toEndRequest(await readBody(c));
    if ('error' in request) {
      return sendBadRequest(c, request.error);
    }
    const response = await telemetry.endJourney({
      journeyId: request.value.journeyId,
      complete: request.value.complete ?? false,
      ...(request.value.game !== undefined
        ? { game: request.value.game }
        : {}),
    });
    return c.json(response);
  } catch (error) {
    return sendServerError(c, error);
  }
});

telemetryRouter.post('/journey/app-ready', async (c) => {
  try {
    const response = await telemetry.appReady();
    return c.json(response);
  } catch (error) {
    return sendServerError(c, error);
  }
});
