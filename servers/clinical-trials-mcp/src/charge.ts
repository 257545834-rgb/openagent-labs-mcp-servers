import { Actor, log } from 'apify';

export interface ChargeResult {
    charged: boolean;
    limitReached: boolean;
}

/**
 * Safely charges a Pay-Per-Event (PPE) event.
 * Never throws during local runs where PPE charging is not configured.
 * Only call this AFTER real, non-empty data has been produced.
 */
export async function safeCharge(eventName: string, count = 1): Promise<ChargeResult> {
    if (count <= 0) {
        return { charged: false, limitReached: false };
    }

    try {
        const result = await Actor.charge({ eventName, count });
        const limitReached = Boolean(result?.eventChargeLimitReached);
        if (limitReached) {
            log.info(`Charge limit reached after billing event "${eventName}" (count=${count}). Stopping gracefully.`);
        }
        return { charged: true, limitReached };
    } catch (error) {
        // Local runs or unmonetized test runs may reject charging calls; log at debug level only.
        log.debug(`Skipping PPE charge for "${eventName}" (count=${count}): ${(error as Error).message}`);
        return { charged: false, limitReached: false };
    }
}
