import { connect } from './core/network.mjs'; import * as w from './core/wallet.mjs';
const { server, cfg } = await connect('mainnet','https://stellar.api.onfinality.io/public'); const T=Object.fromEntries(w.knownAssets(cfg).map(a=>[a.code,a]));
for (const c of ['ETH','BTC','ETH','BTC']) { const t0=Date.now(); try { const q=await w.quoteSwap(server,cfg,{fromSac:T.XLM.sac,toSac:T[c].sac,units:w.parseUnits('2')}); console.log(c,'OK',q.venue,Date.now()-t0);} catch(e){console.log(c,'FAIL',Date.now()-t0);} }
