/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

/**
 * IAppMetadata — identifying details and settings of the running application
 *
 * InfiniteNodeApplication, InfiniteNodeWorker and the seeder register it in the DI container as `appMetadata`
 * before the infrastructure services start, so any service or controller can take it as a constructor parameter.
 * It carries a secret (`verificationCodeSecret`): never log or serialize it. The registered object exposes the secret
 * through a getter, so `JSON.stringify()` and object spread leave it out.
 */
export interface IAppMetadata {
  readonly name: string;
  readonly version: string;
  readonly url: string;
  readonly port: string;
  readonly environment: string;
  /** The HMAC key of the emailed 6-digit verification and password reset codes (`VERIFICATION_CODE_SECRET`). */
  readonly verificationCodeSecret: string;
}
