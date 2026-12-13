/* =====================================================================
   PRAN NÒT - live-rtc.js
   Odyo an dirèk WebRTC pou "Kou an dirèk" :
   - siyalizasyon sou kanal Supabase Realtime "live:<session_id>"
     (prive lè Realtime Authorization disponib)
   - pwofesè a (host) voye odyo a bay chak moun k ap koute (pi plis 5)
   - STUN piblik gratis ; pa gen TURN, kidonk kèk rezo ka bloke koneksyon an
   ===================================================================== */

export const MAX_LISTENERS = 5;
const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

function openChannel(sessionId, me, onBind) {
  const db = window.db;
  const ch = db.channel(`live:${sessionId}`, {
    config: { private: true, broadcast: { self: false, ack: false }, presence: { key: me.id } },
  });
  onBind(ch);
  return new Promise((resolve) => {
    let done = false;
    ch.subscribe((status) => {
      if (done) return;
      if (status === 'SUBSCRIBED') { done = true; resolve(ch); return; }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        done = true;
        db.removeChannel(ch);
        onBind(null);
        resolve(null);
      }
    });
  });
}

/* ------------------------------------------------------------------
   Pwofesè / etidyan k ap pataje a
   ------------------------------------------------------------------ */
export class LiveHost {
  constructor({ sessionId, me, onListeners, max = MAX_LISTENERS }) {
    this.sessionId = sessionId;
    this.me = me;
    this.max = max;
    this.onListeners = onListeners || (() => {});
    this.peers = new Map(); // listenerId -> { pc, sender, name }
    this.track = null;
    this.channel = null;
    this.closed = false;
  }

  async start() {
    await openChannel(this.sessionId, this.me, (ch) => {
      if (ch) this.#bind(ch);
      else this.channel = null;
    });
    if (!this.channel) return;
    await this.channel.track({ role: 'host', name: this.me.name || '' });
    this.send('host-ready', {});
  }

  #bind(ch) {
    this.channel = ch;
    ch.on('broadcast', { event: 'hello' }, ({ payload }) => this.#onHello(payload));
    ch.on('broadcast', { event: 'answer' }, ({ payload }) => this.#onAnswer(payload));
    ch.on('broadcast', { event: 'ice' }, ({ payload }) => this.#onIce(payload));
    ch.on('broadcast', { event: 'bye' }, ({ payload }) => this.#drop(payload?.from));
  }

  send(event, payload) {
    if (!this.channel || this.closed) return;
    this.channel.send({ type: 'broadcast', event, payload: { ...payload, from: this.me.id } });
  }

  setStream(stream) {
    this.track = stream?.getAudioTracks?.()[0] || null;
    this.peers.forEach((p) => { try { p.sender.replaceTrack(this.track); } catch { /* ignore */ } });
    this.send('state', { on_air: !!this.track });
  }

  pushTranscript(payload) { this.send('transcript', payload); }
  pushInterim(text) { this.send('interim', { text: String(text || '').slice(-400) }); }

  #emit() {
    this.onListeners([...this.peers.entries()].map(([id, p]) => ({ id, name: p.name, state: p.pc.connectionState })));
  }

  async #onHello({ from, name } = {}) {
    if (!from || this.closed) return;
    if (this.peers.has(from)) this.#drop(from);
    if (this.peers.size >= this.max) {
      this.send('full', { to: from, max: this.max });
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const tr = pc.addTransceiver('audio', { direction: 'sendonly' });
    if (this.track) await tr.sender.replaceTrack(this.track);
    this.peers.set(from, { pc, sender: tr.sender, name: String(name || '').slice(0, 80), ice: [] });
    pc.onicecandidate = (e) => { if (e.candidate) this.send('ice', { to: from, candidate: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) this.#drop(from);
      else this.#emit();
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.send('offer', { to: from, sdp: pc.localDescription.toJSON(), on_air: !!this.track });
    this.#emit();
  }

  async #onAnswer({ from, to, sdp } = {}) {
    if (to !== this.me.id) return;
    const p = this.peers.get(from);
    if (!p || !sdp) return;
    try {
      await p.pc.setRemoteDescription(sdp);
      const queued = p.ice.splice(0);
      for (const c of queued) { try { await p.pc.addIceCandidate(c); } catch { /* ignore */ } }
    } catch (err) { console.warn('[live-rtc] answer', err); }
  }

  async #onIce({ from, to, candidate } = {}) {
    if (to !== this.me.id) return;
    const p = this.peers.get(from);
    if (!p || !candidate) return;
    if (!p.pc.remoteDescription) { p.ice.push(candidate); return; }
    try { await p.pc.addIceCandidate(candidate); } catch { /* ignore */ }
  }

  #drop(id) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    try { p.pc.close(); } catch { /* ignore */ }
    this.#emit();
  }

  async stop() {
    if (this.closed) return;
    this.send('ended', {});
    this.closed = true;
    [...this.peers.keys()].forEach((id) => this.#drop(id));
    if (this.channel) await window.db.removeChannel(this.channel);
    this.channel = null;
  }
}

/* ------------------------------------------------------------------
   Etidyan k ap koute
   ------------------------------------------------------------------ */
export class LiveListener {
  constructor({ sessionId, me, hostId, audioEl, onState, onTranscript, onInterim, onEnded }) {
    this.sessionId = sessionId;
    this.expectedHost = hostId || null;
    this.me = me;
    this.audioEl = audioEl;
    this.onState = onState || (() => {});
    this.onTranscript = onTranscript || (() => {});
    this.onInterim = onInterim || (() => {});
    this.onEnded = onEnded || (() => {});
    this.pc = null;
    this.channel = null;
    this.listening = false;
    this.retryTimer = null;
    this.hostId = null;
    this.ice = [];
  }

  async open() {
    await openChannel(this.sessionId, this.me, (ch) => {
      if (ch) this.#bind(ch);
      else this.channel = null;
    });
  }

  #bind(ch) {
    this.channel = ch;
    const host = (fn) => ({ payload }) => {
      if (this.expectedHost && payload?.from !== this.expectedHost) return;
      fn(payload || {});
    };
    ch.on('broadcast', { event: 'offer' }, host((p) => this.#onOffer(p)));
    ch.on('broadcast', { event: 'ice' }, host((p) => this.#onIce(p)));
    ch.on('broadcast', { event: 'full' }, host((payload) => {
      if (payload?.to !== this.me.id) return;
      this.#closePc();
      this.listening = false;
      this.onState('full');
    }));
    ch.on('broadcast', { event: 'host-ready' }, host(() => { if (this.listening) this.#hello(); }));
    ch.on('broadcast', { event: 'state' }, host((payload) => { if (this.listening) this.onState(payload.on_air ? 'on_air' : 'paused'); }));
    ch.on('broadcast', { event: 'transcript' }, host((payload) => this.onTranscript(payload)));
    ch.on('broadcast', { event: 'interim' }, host((payload) => this.onInterim(payload.text || '')));
    ch.on('broadcast', { event: 'ended' }, host(() => { this.#closePc(); this.listening = false; this.onEnded(); }));
  }

  send(event, payload) {
    this.channel?.send({ type: 'broadcast', event, payload: { ...payload, from: this.me.id } });
  }

  #hello() {
    this.onState('connecting');
    this.send('hello', { name: this.me.name || '' });
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      if (this.listening && (!this.pc || this.pc.connectionState !== 'connected')) this.onState('waiting_host');
    }, 9000);
  }

  async listen() {
    if (!this.channel) await this.open();
    this.listening = true;
    this.#hello();
  }

  async #onOffer({ from, to, sdp, on_air: onAir } = {}) {
    if (to !== this.me.id || !this.listening || !sdp) return;
    this.hostId = from;
    this.#closePc();
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;
    this.ice = this.ice.filter((x) => x.from === from);
    pc.ontrack = (e) => {
      const stream = e.streams?.[0] || new MediaStream([e.track]);
      this.audioEl.srcObject = stream;
      this.audioEl.play().catch(() => this.onState('needs_tap'));
    };
    pc.onicecandidate = (e) => { if (e.candidate) this.send('ice', { to: this.hostId, candidate: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return;
      if (pc.connectionState === 'connected') { clearTimeout(this.retryTimer); this.onState(onAir === false ? 'paused' : 'on_air'); }
      if (pc.connectionState === 'failed') this.onState('failed');
    };
    await pc.setRemoteDescription(sdp);
    if (pc !== this.pc) return;
    const queued = this.ice.splice(0);
    for (const x of queued) { try { await pc.addIceCandidate(x.candidate); } catch { /* ignore */ } }
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    this.send('answer', { to: this.hostId, sdp: pc.localDescription.toJSON() });
  }

  async #onIce({ from, to, candidate } = {}) {
    if (to !== this.me.id || !candidate) return;
    if (!this.pc || !this.pc.remoteDescription || from !== this.hostId) {
      if (this.ice.length < 60) this.ice.push({ from, candidate });
      return;
    }
    try { await this.pc.addIceCandidate(candidate); } catch { /* ignore */ }
  }

  #closePc() {
    if (this.pc) { try { this.pc.close(); } catch { /* ignore */ } }
    this.pc = null;
    if (this.audioEl) this.audioEl.srcObject = null;
  }

  async stopListening() {
    this.listening = false;
    clearTimeout(this.retryTimer);
    this.send('bye', {});
    this.#closePc();
  }

  async close() {
    if (this.listening) await this.stopListening();
    if (this.channel) await window.db.removeChannel(this.channel);
    this.channel = null;
  }
}
