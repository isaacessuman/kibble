/** The message the admin signs to run a town-clock job from the control room (NEP-413). */
export const adminMessage = (job: string, at: number) => `Kibble admin: run ${job} at ${at}`;
export const ADMIN_RECIPIENT = "playkibble.netlify.app";
