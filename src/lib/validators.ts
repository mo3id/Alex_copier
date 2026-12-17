/**
 * Small format checks shared by the routes that accept a value from a person.
 *
 * They live here so one rule is applied everywhere instead of each route
 * keeping its own copy: a company email was accepted in any shape and stored
 * as typed, while the customer importer already refused the same string.
 */

/** `name@host.tld`, with no spaces and a dotted domain. */
export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}
