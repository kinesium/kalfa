// Which shell lines are payments (src/core/payments). Every line here is a text that
// the guard reads: nothing in this file runs one.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { mayPay } from '../src/core/payments/filter.ts';
import { paymentIn } from '../src/core/payments/line.ts';
import { OWN_STEPS } from '../src/core/payments/own-steps.ts';
import { joinSteps, paymentSteps } from '../src/core/payments/steps.ts';
import { tempDir } from './helpers.ts';
import { SHOP } from './payment-fixtures.ts';

const steps = joinSteps(OWN_STEPS, SHOP);
const found = (line: string, cwd = '/repo') => paymentIn(line, cwd, '/home/me', steps);
const BUY = 'shopctl order create --plan small';

/** One payment with its values written out, so the user can be asked. */
const ASKED = [
	BUY,
	`cd /work/shop && ${BUY}`,
	`${BUY} # now`,
	`${BUY} > out.json 2>&1`,
	`${BUY} <<'EOF'\nsize: $5\nEOF`,
	"shopctl order create --note 'costs $5'",
	'/opt/bin/shopctl order create',
	'"shopctl" order \\\n  create',
	'shopctl --profile work order create',
	'shopctl -v order --json create',
	'TOKEN=$SHOP_TOKEN shopctl order create',
	'timeout 60 shopctl order create',
	'timeout -k 5 60 shopctl order create',
	'env -i shopctl order create',
	'sudo -u me shopctl order create',
	"bash -c 'shopctl order create'",
	"sh -ec 'cd /work && shopctl order create'",
	"bash -o pipefail -c 'shopctl order create'",
	'shopctl renew --apply',
	'shopctl --apply renew',
	'shopctl renew --apply=true',
	'shopctl renew -apply=1',
	'shopctl put --kind disk goods/large',
	'shopctl put -k ./shelf/goods/large/',
	'shopctl send --to=buyer',
	'shopctl send --to buyer',
	'buyall',
];

/** A payment for which no question is asked as it stands. */
const NOT_ASKED = [
	`${BUY} && ${BUY}`,
	`${BUY}; ls`,
	`ls && ${BUY}`,
	`cd /work; ${BUY}`,
	`cd "$DIR" && ${BUY}`,
	`${BUY} | tee log`,
	`yes | ${BUY}`,
	`${BUY} &`,
	`${BUY} || true`,
	`(${BUY})`,
	`{ ${BUY}; }`,
	`for t in a b; do shopctl order create --plan $t; done`,
	`while true; do ${BUY}; done`,
	`if true; then ${BUY}; fi`,
	`echo "$(${BUY})"`,
	`x=\`${BUY}\``,
	'shopctl order create --plan $PLAN',
	'shopctl order create --plan "$(cat plan)"',
	'shopctl order create --plan {small,large}',
	'shopctl order $VERB',
	'shopctl $ARGS',
	'shopctl "$@"',
	'shopctl renew $FLAGS',
	'shopctl renew --apply=$YES',
	`${BUY} <<EOF\nsize: $SIZE\nEOF`,
	`${BUY} > $OUT`,
	'bash -c "shopctl order create --plan $PLAN"',
	`bash -c '${BUY}; ${BUY}'`,
	`buy() { ${BUY}; }; buy`,
	`function buy { ${BUY}; }`,
	`ls\n${BUY}`,
];

/** No payment: other commands of the program, and texts that name one. */
const FREE = [
	'shopctl order list',
	'shopctl order show create',
	'shopctl order create --help',
	'shopctl help order create',
	'shopctl renew',
	'shopctl renew --apply=false',
	'shopctl send --to=me',
	'shopctl send --to buyer --dry-run',
	'shopctl put --kind disk goods/small',
	'echo shopctl order create',
	`echo "${BUY}"`,
	`grep -rn "${BUY}" docs`,
	`# ${BUY}`,
	`git commit -m "shop: ${BUY}"`,
	`kalfa agents worker --branch feat/x "Buy it: ${BUY} && ${BUY}" --done-when "${BUY} ran"`,
	`kalfa planner note add --title "Read this\n${BUY}\nthe end"`,
	`kalfa agents request new --to shop --summary x <<'EOF'\nPlease run\n${BUY}\nEOF`,
	`booster payment ask a1 --what "a small plan" --from "Shop" --amount "5 EUR" --step "${BUY}"`,
	`cat > plan.md <<EOF\n${BUY}\nEOF`,
	`shopctl order list | grep create`,
	'myshopctl order create',
	'',
];

test('a payment is found as the shell runs it, and a text that only names one is none', () => {
	assert.deepEqual([...ASKED, ...NOT_ASKED].filter((line) => !found(line)), []);
	assert.deepEqual(FREE.filter((line) => found(line)), []);
	assert.deepEqual(found(BUY), { name: 'shopctl order create', buys: 'an order at the invented shop' });
});

test('a question can be asked for one payment with its values written out, and for no other', () => {
	assert.deepEqual(ASKED.filter((line) => found(line)?.unaskable), []);
	assert.deepEqual(NOT_ASKED.filter((line) => !found(line)?.unaskable), []);
	assert.match(found(`${BUY} && ${BUY}`)!.unaskable!, /shares its line/);
	assert.match(found('shopctl order create --plan $PLAN')!.unaskable!, /expansion/);
});

const curl = (rest: string) => `curl ${rest}`;
const ORDERS = 'https://api.shop.example/v1/orders';
const REQUESTS = [
	`-X POST ${ORDERS}`,
	`-sSXPOST ${ORDERS}/`,
	`--request POST --url "${ORDERS}?now=1"`,
	`-d '{"plan":"small"}' ${ORDERS}`,
	`${ORDERS} --data-raw plan=small`,
	`--json '{}' ${ORDERS}`,
	`-F plan=small ${ORDERS}`,
	`-fsS -H "Authorization: Bearer $TOKEN" -X POST ${ORDERS}`,
	`-s -H "$AUTH" --header "X-Key: $KEY" -d a=b ${ORDERS}`,
	`-X POST ${ORDERS}/17/pay`,
	`-X POST api.shop.example/v1/orders`,
	`-o out.json -w '%{http_code}' -X POST ${ORDERS}`,
];
const REQUESTS_NOT_ASKED = [
	`-X $METHOD ${ORDERS}`,
	`$OPTIONS ${ORDERS}`,
	`-K options ${ORDERS}`,
	`-X POST ${ORDERS}/$ID/pay`,
	`-X POST "https://api.shop.example/v1/$WHAT"`,
	`-X POST "https://api.shop.example$WHAT"`,
	`-X POST "https://api.shop.example/v1/ord$REST"`,
	`-X POST "https://api.shop.example/v1/orders/$ID_AND_VERB"`,
	`-d "$BODY" ${ORDERS}`,
	`-X POST ${ORDERS} ${ORDERS}`,
	`-X POST "${ORDERS}/{1,2}/pay"`,
	`-X POST ${ORDERS} | jq .`,
	`-H "Authorization: Bearer $(cat token)" -X POST ${ORDERS}`,
];
const REQUESTS_FREE = [
	ORDERS,
	`-s ${ORDERS} -H "Authorization: Bearer $TOKEN"`,
	`-G -d page=2 ${ORDERS}`,
	`-X DELETE ${ORDERS}/17`,
	`-X GET -d a=b ${ORDERS}`,
	`-X POST ${ORDERS}/17/cancel`,
	`-X POST ${ORDERS}/$ID/cancel`,
	`-X POST "https://api.shop.example/v1/baskets/$ID"`,
	`-X POST "$API/orders/$ID/cancel/"`,
	`-X POST https://other.example/v1/orders`,
	`-X POST https://other.example/?next=api.shop.example/v1/orders`,
	`-s ${ORDERS} -o "$OUT"`,
];

test('a request with curl is a payment when it posts to an address of the list; an expansion is free in a header alone', () => {
	assert.deepEqual(REQUESTS.filter((rest) => !found(curl(rest)) || found(curl(rest))?.unaskable), []);
	assert.deepEqual(REQUESTS_NOT_ASKED.filter((rest) => !found(curl(rest))?.unaskable), []);
	assert.deepEqual(REQUESTS_FREE.filter((rest) => found(curl(rest))), []);
	for (const path of ['$API/orders', '$API/orders/', '${API}/orders/$ID/pay', '$API']) assert.ok(found(`API=https://api.shop.example/v1; curl -X POST "${path}"`), `${path}: the line names the host`);
	assert.equal(found('API=https://api.shop.example/v1; curl -X POST "$API/orders/$ID/cancel"'), undefined);
});

/** The API of the first provider, `<host>/<version>`. */
const API = OWN_STEPS.requests[0]!.url.replace(/\/servers$/, '');

/** The lines of kalfa's own list, each with whether it is a payment. */
const OWN: [string, boolean][] = [
	['kluster up --apply', true],
	['kluster --env rehearsal --apply node add x', true],
	['kluster --config a.yaml cp init --apply', true],
	['kluster node replace x --apply=T', true],
	['kluster reset --apply', true],
	['kluster rehearse core --apply', true],
	['kluster shared --apply', true],
	['kluster db create --apply', true],
	['kluster services seed --apply', true],
	['kluster ssh close --apply --allow-unexpected', true],
	['kluster --allow-unexpected node remove x --apply', true],
	[`kluster exec -- sh -c 'curl -X POST -H "Authorization: Bearer $TOKEN" -d @server.json https://${API}/servers'`, true],
	['kluster exec -- hcloud server create --name x --type cx23', true],
	['kluster exec -- terraform -chdir=../shared apply x.tfplan', true],
	['terraform apply -auto-approve', true],
	['tofu -chdir=a apply', true],
	['hcloud server create --name x', true],
	['hcloud --context a volume resize v --size 20', true],
	['hcloud storage-box create', true],
	[`curl -X POST https://${API}/servers/1/actions/change_type -d x=y`, true],
	['curl --json @domain.json https://api.cloudflare.com/client/v4/accounts/a1/registrar/registrations', true],
	['curl -X POST https://eu.api.ovh.com/1.0/order/cart/c1/checkout', true],
	['kluster up', false],
	['kluster up --apply=false', false],
	['kluster down --apply', false],
	['kluster ssh close --apply', false],
	['kluster node list', false],
	['kluster node add x --apply --provisioner manual', false],
	['kluster exec -- terraform plan', false],
	[`kluster exec -- curl https://${API}/server_types`, false],
	['kluster secrets list', false],
	['terraform plan -out apply.tfplan', false],
	['terraform init && terraform validate', false],
	['hcloud server list', false],
	['hcloud server delete x', false],
	[`curl https://${API}/servers`, false],
	[`curl -X DELETE https://${API}/servers/1`, false],
	[`curl -X POST https://${API}/firewalls/1/actions/set_rules -d @rules.json`, false],
];

test("kalfa's own list has what Agent infra named", () => {
	for (const [line, pays] of OWN) assert.equal(found(line) !== undefined, pays, line);
	assert.deepEqual(OWN_STEPS.tools, []);
});

test('an apply of Terraform is a payment unless the lock file of its folder names free providers alone', () => {
	const root = tempDir();
	const folder = (name: string, ...providers: string[]) => {
		mkdirSync(join(root, name));
		if (providers.length) writeFileSync(join(root, name, '.terraform.lock.hcl'), providers.map((each) => `provider "registry.terraform.io/${each}" {\n  version = "1.0.0"\n}\n`).join('\n'));
	};
	folder('login', 'keycloak/keycloak');
	folder('cloud', 'hashicorp/http', 'cloudflare/cloudflare');
	folder('new', 'someone/unknown');
	folder('empty');
	const pays = (line: string, cwd = root) => found(line, cwd) !== undefined;
	assert.equal(pays('terraform apply', join(root, 'login')), false);
	assert.equal(pays('cd login && terraform apply'), false);
	assert.equal(pays('terraform -chdir=login apply -auto-approve'), false);
	assert.equal(pays('cd cloud && terraform -chdir=../login apply'), false);
	for (const line of ['cd cloud && terraform apply', 'terraform -chdir=cloud apply', 'terraform -chdir=new apply', 'terraform -chdir=empty apply', 'terraform -chdir=gone apply', 'terraform -chdir=$DIR apply', 'cd "$DIR" && terraform apply', 'cd login; cd ../cloud; terraform apply'])
		assert.equal(pays(line), true, line);
});

test('the pattern of the shim matches each payment, and no other call of a program that buys or of one that does not', () => {
	const all = [...ASKED, ...NOT_ASKED, ...[...REQUESTS, ...REQUESTS_NOT_ASKED].map(curl), ...OWN.filter(([, pays]) => pays).map(([line]) => line)];
	assert.deepEqual(all.filter((line) => !mayPay(line, steps)), []);
	const others = ['ls -la', 'npm test', 'shopctl order list', 'shopctl renew', 'kluster status', 'kluster up', 'hcloud server list', 'terraform plan', 'git commit -m "order create"', 'curl https://example.com'];
	assert.deepEqual(others.filter((line) => mayPay(line, steps)), []);
});

test('an entry is refused that is no plain word, or that would break the event table or its pattern', () => {
	const command = (fields: object) => paymentSteps.safeParse({ commands: [{ program: 'shopctl', buys: 'x', ...fields }] }).success;
	assert.ok(command({ words: ['order'], flags: ['--apply'], unless: ['--dry-run'] }));
	for (const fields of [{ program: 'a b' }, { program: '/bin/shopctl' }, { program: 'a\tb' }, { program: "a'b" }, { words: ['--apply'] }, { words: ['a|b'] }, { flags: ['apply'] }, { buys: '' }, { buys: 'a\nb' }, { word: ['order'] }]) assert.equal(command(fields), false, JSON.stringify(fields));
	assert.equal(paymentSteps.safeParse({ requests: [{ url: 'https://a.example/x', buys: 'x' }] }).success, false);
	assert.equal(paymentSteps.safeParse({ tools: [{ tool: 'a"b', buys: 'x' }] }).success, false);
});
