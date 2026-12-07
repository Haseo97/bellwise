import { SEPOLIA_DEPLOYMENT, basescanSepolia } from "./deployment";

/** Public source repository and the exact commit this build was made from. */
export const REPO_URL = "https://github.com/Haseo97/bellwise";
export const BUILD_COMMIT = process.env.NEXT_PUBLIC_BUILD_COMMIT ?? "";
export const BUILD_COMMIT_URL = BUILD_COMMIT ? `${REPO_URL}/commit/${BUILD_COMMIT}` : REPO_URL;
export const CONTRACT_URL = SEPOLIA_DEPLOYMENT.basketScheduler
  ? basescanSepolia(`address/${SEPOLIA_DEPLOYMENT.basketScheduler}`)
  : null;
export const CONTRACT_SOURCE_URL = SEPOLIA_DEPLOYMENT.basketScheduler
  ? `https://repo.sourcify.dev/84532/${SEPOLIA_DEPLOYMENT.basketScheduler}`
  : null;
