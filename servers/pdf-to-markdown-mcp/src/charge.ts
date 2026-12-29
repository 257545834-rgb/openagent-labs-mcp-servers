import { Actor, log } from 'apify';

export interface ChargeResult {
    charged: boolean;
    limitReached: boolean;
}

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
        log.debug(`Skipping PPE charge for "${eventName}" (count=${count}): ${(error as Error).message}`);
        return { charged: false, limitReached: false };
    }
}
