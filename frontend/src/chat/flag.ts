/**
 * Build-time flag for the chat command interface (#257, design: Migration Plan).
 * Default on; `VITE_CHAT_ENABLED=false npm run build` hides the header trigger and
 * keeps the chat chunk out of the initial bundle (it is lazy-loaded behind the trigger).
 */
export const chatEnabled: boolean = import.meta.env.VITE_CHAT_ENABLED !== 'false';
