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

/** One payment behind each program of the list that runs a command, with all of it in the line. */
const BEHIND = [
	...['command', 'exec', 'builtin', 'nohup', 'env', 'sudo', 'doas', 'time', 'gtime', 'nice', 'gnice', 'ionice', 'caffeinate', 'setsid', 'stdbuf', 'gstdbuf', 'arch', 'unbuffer', 'chronic', 'systemd-run', 'systemd-inhibit', 'npx', 'bunx'].map((runner) => `${runner} ${BUY}`),
	`nice -n 5 ${BUY}`,
	`nice -n5 ${BUY}`,
	`nice --adjustment 5 -- ${BUY}`,
	`/usr/bin/nice -5 ${BUY}`,
	`/usr/bin/env -i PLAN=small ${BUY}`,
	`time -p ${BUY}`,
	`caffeinate -i ${BUY}`,
	`caffeinate -dims -t 3600 ${BUY}`,
	`cd /work/shop && caffeinate -i ${BUY}`,
	`stdbuf -oL -e 0 ${BUY}`,
	`doas -u me ${BUY}`,
	`arch -arch x86_64 ${BUY}`,
	`timeout 300 taskset -c 10,11 ${BUY}`,
	`gtimeout -k 5 300 ${BUY}`,
	`chrt -b 0 ${BUY}`,
	`flock -n /run/shop.lock ${BUY}`,
	`flock /run/shop.lock -c "${BUY}"`,
	`script -q /dev/null ${BUY}`,
	`script -qc "${BUY}" /dev/null`,
	`su - me -c "${BUY}"`,
	`sudo -E nice -n 5 env -u PLAN ${BUY}`,
	`nice -n 5 bash -c 'cd /work && ${BUY}'`,
	`TOKEN=$SHOP_TOKEN nice ${BUY}`,
	`eval "${BUY}"`,
	`eval ${BUY}`,
	`eval 'nice -n 5 ${BUY}'`,
	`ssh host "${BUY}"`,
	`ssh host ${BUY}`,
	`ssh -i key -p22 me@host "cd /work && ${BUY}"`,
	`ssh -tt -o BatchMode=yes host -- sudo ${BUY}`,
	`docker exec -it shop ${BUY}`,
	`docker run --rm -e SHOP_TOKEN shop:1 ${BUY}`,
	`docker compose exec shop ${BUY}`,
	`podman run --rm shop:1 sh -c "${BUY}"`,
	`kubectl exec -n shop deploy/shop -c web -- ${BUY}`,
	`kluster exec -- nice ${BUY}`,
	`op run -- ${BUY}`,
	`op run --env-file=.env --no-masking -- ${BUY}`,
	`doppler run -c prod -- ${BUY}`,
	`doppler run --command "${BUY}"`,
	`infisical run --command="${BUY}"`,
	`direnv exec . ${BUY}`,
	`aws-vault exec shop -- ${BUY}`,
	`chamber exec shop -- ${BUY}`,
	`mise exec node@24 -- ${BUY}`,
	`mise x -- ${BUY}`,
	`npx -y -p shop ${BUY}`,
	`npx -c "${BUY}"`,
	`npm exec -- ${BUY}`,
	...['npx', 'mise exec --', 'flock /run/shop.lock', 'script -q /dev/null'].map((runner) => `${runner} ${BUY} -c small`),
	`pnpm exec ${BUY}`,
	`yarn exec ${BUY}`,
	`bun x ${BUY}`,
	`nix shell nixpkgs#shop -c ${BUY}`,
	`nix develop --command ${BUY}`,
	`nix-shell -p shop --run "${BUY}"`,
	`bash <<'EOF'\n${BUY}\nEOF`,
	`bash -s -- x <<EOF\n${BUY}\nEOF`,
	`sudo sh -e <<-'EOF'\n\t${BUY}\n\tEOF`,
	`bash <<< "${BUY}"`,
	`ssh host <<'EOF'\n${BUY}\nEOF`,
	`ssh host 'bash -s' <<'EOF'\n${BUY}\nEOF`,
	`kubectl exec -i shop -- sh <<'EOF'\n${BUY}\nEOF`,
];

/** One behind such a program for which no question is asked: the line does not show all of it, or it can run more than once. */
const BEHIND_NOT_ASKED = [
	`xargs ${BUY}`,
	'xargs buyall',
	`echo small | xargs -n 1 -P 4 ${BUY}`,
	'echo create | xargs shopctl order',
	'echo order create | xargs shopctl',
	'cat verbs | gxargs -0 nice -n 5 shopctl order',
	'xargs -a verbs sudo -E shopctl order',
	'cat verbs | sudo -E xargs shopctl order',
	'xargs -I{} shopctl order {} --plan small',
	"xargs -I '{}' shopctl order '{}'",
	'xargs -I % shopctl order %',
	"xargs -J % sh -c 'shopctl order \"%\"'",
	'xargs --replace=VERB shopctl order VERB',
	`xargs sh -c '${BUY} --note "$1"' _`,
	`xargs -I{} ssh {} "${BUY}"`,
	`parallel ${BUY} ::: a b`,
	`parallel -j 2 "shopctl order {}" ::: create`,
	`watch ${BUY}`,
	`gwatch -n 5 "${BUY}"`,
	`find . -name '*.plan' -exec ${BUY} {} \\;`,
	`find . -type f -exec grep -q x {} \\; -exec shopctl order {} +`,
	`gfind . -execdir sh -c '${BUY}' \\;`,
	`fd -e plan -x ${BUY}`,
	`nice -n 5 ${BUY} | tee log`,
	`nice -n 5 ${BUY} && caffeinate -i ${BUY}`,
	'nice -n 5 shopctl order create --plan $PLAN',
	`nice -n $N ${BUY}`,
	`nice $OPTIONS ${BUY}`,
	`$SUDO ${BUY}`,
	`ssh $HOST "${BUY}"`,
	'ssh host "shopctl order create --plan $PLAN"',
	'ssh host "shopctl order $VERB"',
	'ssh host "shopctl $VERB"',
	`ssh host "${BUY}; ${BUY}"`,
	`eval "${BUY} && ${BUY}"`,
	'eval "shopctl order $VERB"',
	`eval "$(op signin)" && ${BUY}`,
	'bash -c "shopctl order $VERB"',
	`op run -- sh -c '${BUY} --token "$SHOP_TOKEN"'`,
	`echo "${BUY}" | sh`,
	`echo -e "ls\\n${BUY}" | bash -s`,
	`printf '%s\\n' "${BUY}" | ssh host`,
	`printf '${BUY}\\n' | sudo sh`,
	`cat <<'EOF' | bash\n${BUY}\nEOF`,
	`bash <<EOF\nshopctl order create --plan $PLAN\nEOF`,
	`bash <<'EOF'\nset -e\n${BUY}\nEOF`,
	`ssh host <<'EOF'\ncd /work\n${BUY}\nEOF`,
	`x=$(echo "${BUY}" | sh)`,
];

/** What such a program runs is no payment, or only names one. */
const BEHIND_FREE = [
	'nice -n 5 shopctl order list',
	`nice -n 5 echo ${BUY}`,
	`caffeinate -i grep -rn "${BUY}" docs`,
	`sudo -u me git commit -m "shop: ${BUY}"`,
	'nice shopctl order create --help',
	`eval "echo ${BUY}"`,
	'eval "$(op signin)"',
	'eval "$COMMAND"',
	`ssh host "grep -rn '${BUY}' docs"`,
	'ssh host shopctl order list',
	'ssh -L 8080:localhost:80 host',
	`op run -- kalfa planner note add --title "${BUY}"`,
	'cat ids | xargs shopctl order show',
	'cat ids | xargs -I{} shopctl order cancel {}',
	`xargs grep -n "${BUY}"`,
	'find . -name shopctl -exec shopctl order show {} \\;',
	`find . -name "${BUY}"`,
	`watch -n 5 'shopctl order list | grep create'`,
	`docker run --rm shop:1 echo "${BUY}"`,
	`docker build -t shop:1 --label "${BUY}" .`,
	`kubectl exec shop -- cat "${BUY}"`,
	`npm run shop -- "${BUY}"`,
	`echo "${BUY}" | cat`,
	`echo "${BUY}" | tee plan.md`,
	`echo "${BUY}" | sh plan.sh`,
	`echo "${BUY}" | ssh host 'cat > plan.md'`,
	`cat <<'EOF' | kalfa agents request new --to shop --summary x\n${BUY}\nEOF`,
	`bash plan.sh <<'EOF'\n${BUY}\nEOF`,
	`bash -c 'cat > plan.md' <<'EOF'\n${BUY}\nEOF`,
	`bash <<'EOF'\necho "${BUY}"\nEOF`,
	`bash <<'EOF'\ncat > plan.md <<'END'\n${BUY}\nEND\nEOF`,
	`ssh host <<'EOF'\nshopctl order list\nEOF`,
];

test('a payment behind a program that runs it, or in the text that a shell reads, is found, and a question is asked where the line shows all of it', () => {
	assert.deepEqual(BEHIND.filter((line) => !found(line) || found(line)?.unaskable).map((line) => [line, found(line)]), []);
	assert.deepEqual(BEHIND_NOT_ASKED.filter((line) => !found(line)?.unaskable), []);
	assert.deepEqual(BEHIND_FREE.filter((line) => found(line)), []);
	for (const line of [`xargs ${BUY}`, `watch ${BUY}`, `find . -exec ${BUY} \\;`]) assert.match(found(line)!.unaskable!, /more than once or with words that the line does not show/, line);
});

test('an entry for a program that hands a command on still counts, once', () => {
	const own = joinSteps(steps, paymentSteps.parse({ commands: [{ program: 'npx', words: ['shop-cli', 'buy'], buys: 'x' }, { program: 'ssh', words: ['shop', 'buy'], buys: 'x' }] }));
	for (const line of ['npx shop-cli buy', 'ssh shop buy', `npx ${BUY}`]) assert.deepEqual(Object.keys(paymentIn(line, '/repo', '/home/me', own) ?? {}), ['name', 'buys'], line);
	assert.equal(found('kluster exec -- kluster node remove x --apply --allow-unexpected')?.unaskable, undefined);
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
	assert.equal(pays('cd login && nice terraform apply'), false);
	for (const line of ['cd login && ssh host terraform apply', 'cd login && docker run --rm infra:1 terraform apply', 'cd cloud && nice terraform apply']) assert.equal(pays(line), true, line);
	for (const line of ['cd cloud && terraform apply', 'terraform -chdir=cloud apply', 'terraform -chdir=new apply', 'terraform -chdir=empty apply', 'terraform -chdir=gone apply', 'terraform -chdir=$DIR apply', 'cd "$DIR" && terraform apply', 'cd login; cd ../cloud; terraform apply'])
		assert.equal(pays(line), true, line);
});

test('the pattern of the shim matches each payment, and no other call of a program that buys or of one that does not', () => {
	const all = [...ASKED, ...NOT_ASKED, ...BEHIND, ...BEHIND_NOT_ASKED, ...[...REQUESTS, ...REQUESTS_NOT_ASKED].map(curl), ...OWN.filter(([, pays]) => pays).map(([line]) => line)];
	assert.deepEqual(all.filter((line) => !mayPay(line, steps)), []);
	const others = ['ls -la', 'npm test', 'shopctl order list', 'shopctl renew', 'kluster status', 'kluster up', 'hcloud server list', 'terraform plan', 'git commit -m "order create"', 'curl https://example.com', 'nice -n 5 npm test', 'ls | xargs rm', 'find . -exec rm {} \\;', 'ssh host uptime'];
	assert.deepEqual(others.filter((line) => mayPay(line, steps)), []);
});

test('an entry is refused that is no plain word, or that would break the event table or its pattern', () => {
	const command = (fields: object) => paymentSteps.safeParse({ commands: [{ program: 'shopctl', buys: 'x', ...fields }] }).success;
	assert.ok(command({ words: ['order'], flags: ['--apply'], unless: ['--dry-run'] }));
	for (const fields of [{ program: 'a b' }, { program: '/bin/shopctl' }, { program: 'a\tb' }, { program: "a'b" }, { words: ['--apply'] }, { words: ['a|b'] }, { flags: ['apply'] }, { buys: '' }, { buys: 'a\nb' }, { word: ['order'] }]) assert.equal(command(fields), false, JSON.stringify(fields));
	assert.equal(paymentSteps.safeParse({ requests: [{ url: 'https://a.example/x', buys: 'x' }] }).success, false);
	assert.equal(paymentSteps.safeParse({ tools: [{ tool: 'a"b', buys: 'x' }] }).success, false);
});
