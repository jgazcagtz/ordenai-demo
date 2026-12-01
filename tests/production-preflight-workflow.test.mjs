import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const workflowUrl = new URL(
    '../.github/workflows/production-preflight.yml',
    import.meta.url
);
const firebaseDeployUrl = new URL(
    '../.github/workflows/firebase-production-deploy.yml',
    import.meta.url
);

test('production preflight is an exact-SHA manual non-deploying gate', async () => {
    const workflow = await readFile(workflowUrl, 'utf8');

    assert.match(workflow, /^name: Production release preflight$/m);
    assert.match(workflow, /^\s{2}workflow_dispatch:$/m);
    assert.match(workflow, /^\s{2}push:$/m);
    assert.match(workflow, /^\s{4}tags:$/m);
    assert.match(workflow, /^\s{6}- ordenai-production-candidate-\*$/m);
    assert.doesNotMatch(workflow, /^\s{4}branches:/m);
    assert.doesNotMatch(workflow, /^\s{2}pull_request:/m);
    assert.match(workflow, /^\s{2}production-preflight:$/m);
    assert.match(workflow, /^\s{4}name: production-preflight$/m);
    assert.match(workflow, /^\s{4}environment: production$/m);
    assert.match(
        workflow,
        /EVIDENCE_DIR: \$\{\{ github\.workspace \}\}\/\.release-preflight-evidence/
    );
    assert.doesNotMatch(workflow, /EVIDENCE_DIR: \$\{\{ runner\.temp \}\}/);

    assert.match(workflow, /RELEASE_SHA: \$\{\{ github\.sha \}\}/);
    assert.match(
        workflow,
        /group: production-preflight-\$\{\{ github\.sha \}\}/
    );
    assert.match(workflow, /ref: \$\{\{ github\.sha \}\}/);
    assert.match(workflow, /fetch-depth: 0/);
    assert.match(workflow, /test "\$GITHUB_SHA" = "\$RELEASE_SHA"/);
    assert.match(
        workflow,
        /test "\$MANUAL_EXPECTED_SHA" = "\$RELEASE_SHA"/
    );
    assert.match(workflow, /test "\$GITHUB_REF_TYPE" = "branch"/);
    assert.match(workflow, /git fetch --no-tags origin "\$GITHUB_REF"/);
    assert.match(
        workflow,
        /test "\$\(git rev-parse FETCH_HEAD\)" = "\$RELEASE_SHA"/
    );
    assert.match(workflow, /test "\$GITHUB_REF_TYPE" = "tag"/);
    assert.match(
        workflow,
        /\[\[ "\$GITHUB_REF" == refs\/tags\/ordenai-production-candidate-\* \]\]/
    );
    assert.match(
        workflow,
        /git ls-remote --refs origin "\$GITHUB_REF"/
    );
    assert.match(workflow, /test "\$remote_tag_sha" = "\$RELEASE_SHA"/);
    assert.match(workflow, /git cat-file -e "\$\{RELEASE_SHA\}\^\{commit\}"/);
    assert.match(workflow, /VITE_APP_RELEASE: \$\{\{ github\.sha \}\}/);
    assert.match(
        workflow,
        /name: production-preflight-\$\{\{ github\.sha \}\}/
    );
    assert.doesNotMatch(workflow, /ref: \$\{\{ inputs\.expected_sha \}\}/);

    assert.match(workflow, /npm run release:validate -- --json/);
    assert.match(workflow, /npm run release:verify-auth/);
    assert.match(workflow, /AUTH_CONFIG_RESULT/);
    assert.match(workflow, /npm run check/);
    assert.match(
        workflow,
        /npm audit --omit=dev --audit-level=high --json/
    );
    assert.match(workflow, /emulators:exec/);
    assert.match(workflow, /tests\/firebase-rules\.emulator\.test\.mjs/);
    assert.match(workflow, /@lhci\/cli\/src\/cli\.js autorun/);
    assert.match(workflow, /gitleaks\/gitleaks-action@[0-9a-f]{40}/);
    assert.match(workflow, /actions\/upload-artifact@[0-9a-f]{40}/);
    assert.match(workflow, /retention-days: 3/);

    assert.doesNotMatch(workflow, /refs\/heads\/main/);
    assert.doesNotMatch(workflow, /firebase(?:\.js)? deploy/);
    assert.doesNotMatch(workflow, /\bvercel\s+deploy\b/);
    assert.doesNotMatch(workflow, /uses:\s+[^\s]+@v\d/);
    assert.doesNotMatch(workflow, /\bnpx\b/);
});

test('Firebase production policy requires the exact-SHA preflight check', async () => {
    const workflow = await readFile(firebaseDeployUrl, 'utf8');

    assert.match(
        workflow,
        /production-preflight quality secret-scan firebase-rules lighthouse/
    );
    assert.doesNotMatch(
        workflow,
        /production-config quality secret-scan firebase-rules lighthouse/
    );
});
