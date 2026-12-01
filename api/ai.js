import { runSecuredAiHandler } from './_aiSecurity.js';
import { routeAiRequest } from './_aiProviderRouter.js';

export default async function handler(req, res) {
    return runSecuredAiHandler(req, res, (body, access, requestId) =>
        routeAiRequest(body, access, res, { requestId })
    );
}
