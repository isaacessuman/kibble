/* The first odds market opened under upgrade 7's rules (the 25 Oct audit): riddle committed at
   creation, a 0.006 NEAR first-position storage charge, duels with a dispute window. Read on chain
   with the contract's upgrade_7_from view; fixed here after the deploy so the browser needn't ask. */
export const ODDS_UPGRADE7_FROM = Number(process.env.NEXT_PUBLIC_ODDS_UPGRADE7_FROM ?? "10");

/** The one-off storage charge on a first position in market `id`, in NEAR. */
export const positionStorage = (id: string | number) => (Number(id) >= ODDS_UPGRADE7_FROM ? 0.006 : 0.002);
/** The one-off charge on an account's first trade anywhere (contracts/odds ACCOUNT_STORAGE): its fills
    log and trade time. Counted whenever the account has no trade history yet, or before that is known. */
export const ACCOUNT_CHARGE = 0.004;
