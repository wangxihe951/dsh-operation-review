/**
 * Host half of dsh-operation-review.
 *
 * This bundle is deliberately read-only and side-effect free on the Host side.
 * The plugin records operations from the *session projection* that the Web
 * client already holds (contextTimeline: requests / nodes / tool calls), and
 * computes all summaries, five-axis scores and narrative reviews in the Client
 * panel. No custom session event type is appended, no tool is registered, no
 * network request is made, and no profile file is written. A misbehaving panel
 * therefore cannot affect the agent, the session log, or other plugins.
 */
export function apply() {}
