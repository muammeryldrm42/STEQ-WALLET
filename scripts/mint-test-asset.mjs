// Testnet only: mints test launchpad quote assets (scripts/setup-launch-testnet.mjs) to an address.
//   node scripts/mint-test-asset.mjs <G... or C...> <USDC|USDT0> <whole units>
import { readdirSync, readFileSync } from 'node:fs';
import { Address, Keypair, Operation, nativeToScVal } from '@stellar/stellar-sdk';
import { connect, newTx, sendAndWait } from '../core/network.mjs';
import { LAUNCH_QUOTES } from '../core/wallet.mjs';
const [to, code, amount] = process.argv.slice(2);
const f = readdirSync('.smoke-seeds').filter((x) => x.startsWith('testnet-launch-issuer-')).sort().pop();
const issuer = Keypair.fromSecret(readFileSync(`.smoke-seeds/${f}`, 'utf8').trim());
const { server, cfg } = await connect('testnet');
const q = LAUNCH_QUOTES.testnet.find((x) => x.code === code);
const tx = newTx(await server.getAccount(issuer.publicKey()), cfg).addOperation(Operation.invokeContractFunction({ contract: q.sac, function: 'mint', args: [Address.fromString(to).toScVal(), nativeToScVal(BigInt(amount) * 10_000_000n, { type: 'i128' })] })).build();
const r = await server.prepareTransaction(tx); r.sign(issuer); console.log(code, (await sendAndWait(server, r)).hash);
