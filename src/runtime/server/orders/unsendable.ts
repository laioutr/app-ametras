/** An order is not sent: MÖVE would book it wrongly. The message is for the log and names no buyer. */
export class Unsendable extends Error {
  override name = 'Unsendable';
}
