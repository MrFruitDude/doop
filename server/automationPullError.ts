/** What an automation pull step throws when the user can fix it with one
 *  click — the run surfaces `failure` as that click. */
export class AutomationPullError extends Error {
  failure?: 'reconnect'
  constructor(message: string, failure?: 'reconnect') {
    super(message)
    this.failure = failure
  }
}
