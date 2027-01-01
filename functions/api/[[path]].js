// Cloudflare Pages runs this for everything under /api/, and for nothing else of the site.
import { account } from '../../server/account.js';

export const onRequest = ({ request, env }) => account(request, env);
