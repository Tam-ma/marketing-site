/**
 * Cloudflare Pages Function variant of POST /signup.
 *
 * Not used by the current deploy (the Worker in src/index.ts is live), but kept
 * as a thin wrapper over the same code so the two paths can never drift again.
 */

import { handleSignup, type SignupEnv } from '../src/signup';

export async function onRequestPost(context: { request: Request; env: SignupEnv }): Promise<Response> {
  return handleSignup(context.request, context.env);
}

export async function onRequestOptions(context: { request: Request; env: SignupEnv }): Promise<Response> {
  return handleSignup(context.request, context.env);
}
