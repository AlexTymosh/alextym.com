// M01 experiment only. No production imports, credentials, files or external ICE.
export async function setupMusicSpike({publisher}) {
  const pc = new RTCPeerConnection({iceServers: []});
  const ctx = new AudioContext();
  const sources = [];
  const nodes = [];
  const roles = ['voice', 'camera', 'music'];
  const remote = new Map();
  const analyzers = new Map();
  const outputs = new Map();
  const localAnalyzers = new Map();
  const voice = ctx.createMediaStreamDestination();
  const music = ctx.createMediaStreamDestination();
  const localGain = ctx.createGain();
  localGain.gain.value = 0;
  const merger = ctx.createChannelMerger(2);
  function tone(frequency, target, input = 0) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = frequency;
    gain.gain.value = 0.15;
    osc.connect(gain).connect(target, 0, input);
    osc.start();
    sources.push(osc);
    nodes.push(gain);
    return gain;
  }
  function analyze(input) {
    const splitter = ctx.createChannelSplitter(2);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    input.connect(splitter);
    const pair = [0, 1].map(i => {
      const analyzer = ctx.createAnalyser();
      analyzer.fftSize = 4096;
      analyzer.smoothingTimeConstant = 0;
      splitter.connect(analyzer, i);
      analyzer.connect(sink);
      return analyzer;
    });
    sink.connect(ctx.destination);
    nodes.push(splitter, sink, ...pair);
    return pair;
  }
  if (publisher) {
    const voiceInput = tone(330, voice);
    tone(440, merger, 0);
    tone(880, merger, 1);
    merger.connect(music);
    localAnalyzers.set('voice', analyze(voiceInput));
    localAnalyzers.set('music', analyze(merger));
    merger.connect(localGain).connect(ctx.destination);
    for (const kind of ['audio', 'video', 'audio']) pc.addTransceiver(kind, {direction: 'sendrecv'});
    await pc.getTransceivers()[0].sender.replaceTrack(voice.stream.getAudioTracks()[0]);
    await pc.getTransceivers()[2].sender.replaceTrack(music.stream.getAudioTracks()[0]);
  }
  await ctx.resume();
  function role(t) {
    const index = pc.getTransceivers().indexOf(t);
    if (index < 0 || t.mid === null || t.receiver.track.kind !== (index === 1 ? 'video' : 'audio')) {
      throw Error('Unexpected transceiver role');
    }
    return roles[index];
  }
  pc.ontrack = e => {
    const name = role(e.transceiver);
    remote.set(name, e.track);
    if (name === 'camera') return;
    const stream = new MediaStream([e.track]);
    // Chromium may not pull remote audio for Web Audio alone. Keep a real
    // media element playing the very same track for the lifetime of the probe.
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.volume = 0.01;
    audio.srcObject = stream;
    document.body.append(audio);
    const output = {audio, error: null};
    outputs.set(name, output);
    void audio.play().catch(error => {output.error = String(error.name);});
    const source = ctx.createMediaStreamSource(stream);
    nodes.push(source);
    analyzers.set(name, analyze(source));
  };
  function stereo(desc) {
    // Test only: target the third m-line, never the microphone fmtp.
    const sections = desc.sdp.split(/(?=^m=)/m);
    const section = sections[3];
    if (!section?.startsWith('m=audio ')) throw Error('Missing music m-line');
    const opus = section.match(/^a=rtpmap:(\d+) opus\/48000\/2\r?$/mi);
    if (!opus) throw Error('Missing Opus');
    const payload = opus[1];
    const fmtp = new RegExp(`^a=fmtp:${payload} ([^\\r\\n]*)`, 'm');
    if (!fmtp.test(section)) throw Error('Missing Opus fmtp');
    sections[3] = section.replace(fmtp, (_, params) => `a=fmtp:${payload} ${params.split(';').filter(p => !/^(stereo|sprop-stereo|maxaveragebitrate)=/.test(p.trim())).concat(['stereo=1', 'sprop-stereo=1', 'maxaveragebitrate=96000']).join(';')}`);
    return {type: desc.type, sdp: sections.join('')};
  }
  async function local(desc) {
    await pc.setLocalDescription(stereo(desc));
    if (pc.iceGatheringState !== 'complete') await new Promise((ok, fail) => {
      const timer = setTimeout(() => {pc.removeEventListener('icegatheringstatechange', check); fail(Error('ICE timeout'));}, 10000);
      function check() {if (pc.iceGatheringState === 'complete') {clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', check); ok();}}
      pc.addEventListener('icegatheringstatechange', check);
      check();
    });
    return pc.localDescription.toJSON();
  }
  function strength(analyzer, frequency) {
    const bins = new Float32Array(analyzer.frequencyBinCount);
    analyzer.getFloatFrequencyData(bins);
    const index = Math.round(frequency * analyzer.fftSize / ctx.sampleRate);
    const peak = Math.max(...bins.slice(index - 2, index + 3));
    return peak === -Infinity ? -160 : peak;
  }
  function tones(pair) {
    const [left, right] = pair;
    return [strength(left, 440), strength(left, 880), strength(right, 440), strength(right, 880)];
  }
  window.musicSpike = {
    localSample: () => ({contextState: ctx.state, contextTime: ctx.currentTime,
      voice: {tone: localAnalyzers.has('voice') ? strength(localAnalyzers.get('voice')[0], 330) : null},
      music: {tones: localAnalyzers.has('music') ? tones(localAnalyzers.get('music')) : []}}),
    offer: async () => local(await pc.createOffer()),
    answer: async offer => {await pc.setRemoteDescription(offer); return local(await pc.createAnswer());},
    accept: answer => pc.setRemoteDescription(answer),
    connection: () => pc.connectionState,
    mapping: () => pc.getTransceivers().map(t => ({role: role(t), mid: t.mid, kind: t.receiver.track.kind})),
    async sample() {
      const result = {};
      for (const t of pc.getTransceivers()) {
        const streams = [];
        (await t.receiver.getStats()).forEach(s => {
          if (s.type === 'inbound-rtp' && Number.isFinite(s.bytesReceived)) {
            streams.push({id: s.id, ssrc: s.ssrc, bytes: s.bytesReceived,
              audioLevel: s.audioLevel ?? null, totalAudioEnergy: s.totalAudioEnergy ?? null,
              totalSamplesDuration: s.totalSamplesDuration ?? null, totalSamplesReceived: s.totalSamplesReceived ?? null});
          }
        });
        result[role(t)] = {bytes: streams.reduce((sum, s) => sum + s.bytes, 0), streams};
      }
      if (analyzers.has('music')) {
        result.music.tones = tones(analyzers.get('music'));
      }
      if (analyzers.has('voice')) result.voice.tone = strength(analyzers.get('voice')[0], 330);
      result.diagnostics = {contextState: ctx.state, contextTime: ctx.currentTime,
        outputs: Object.fromEntries(Array.from(outputs, ([name, {audio, error}]) => [name, {
          paused: audio.paused, readyState: audio.readyState, currentTime: audio.currentTime, error,
          trackMuted: remote.get(name)?.muted, trackState: remote.get(name)?.readyState
        }]))};
      return result;
    },
    async publish(enabled) {await pc.getTransceivers()[2].sender.replaceTrack(enabled ? music.stream.getAudioTracks()[0] : null);},
    async close() {
      pc.close();
      for (const {audio} of outputs.values()) {audio.pause(); audio.srcObject = null; audio.remove();}
      outputs.clear();
      for (const osc of sources) osc.stop();
      for (const track of [...voice.stream.getTracks(), ...music.stream.getTracks()]) track.stop();
      for (const node of nodes) node.disconnect();
      await ctx.close();
    },
  };
}
