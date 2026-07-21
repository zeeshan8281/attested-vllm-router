// The assembled submission config the anti-abuse gate operates on.
// Shared across the anti-abuse modules (tripwire/judge/gate) so they import
// one Config type instead of each re-declaring their own.
export interface Config {
  instruction: string;
  skills: Record<string, string>;
  agents: Record<string, string>;
}
