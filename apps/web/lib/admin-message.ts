/** The message the admin signs to run a town-clock job from the control room (NEP-413). */
export const adminMessage = (job: string, at: number) => `Kibble admin: run ${job} at ${at}`;
export const ADMIN_RECIPIENT = "playkibble.com";
/** The message the admin signs to open the adoption codes in the control room (NEP-413). */
export const codesMessage = (at: number) => `Kibble admin: open adoption codes at ${at}`;
/** The message the admin signs to set the Sunday champion's NEAR prize ("0": XP only). */
export const prizeMessage = (yocto: string, at: number) => `Kibble admin: set the Sunday prize to ${yocto} yoctoNEAR at ${at}`;
