/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

/** What every domain entity offers: a plain-object view of its getters. */
export interface IDomainEntity {
  /**
   * Convert the entity to a plain object, with every getter's value keyed by the field name without its `_` prefix.
   *
   * @returns {Record<string, unknown>} The entity as a plain object.
   */
  toJSON(): Record<string, unknown>;

  /**
   * Convert the entity to a plain object (an alias for `toJSON()`).
   *
   * @returns {Record<string, unknown>} The entity as a plain object.
   */
  toObject(): Record<string, unknown>;
}
