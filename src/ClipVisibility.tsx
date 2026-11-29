import './clip-visibility.css';
import { useEffect, useRef, useState } from 'react';
import { api, type Clip, type ClipVisibility } from './api';

export function useClipVisibility(clipId: string) {
  const [result, setResult] = useState<{ id: string; data: ClipVisibility }>();
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    if (!clipId) return;
    let active = true;
    let timer: number | undefined;
    let retryDelay = 1200;
    async function poll() {
      try {
        const data = await api.clipVisibility(clipId);
        if (!active) return;
        retryDelay = 1200;
        setError('');
        setResult({ id: clipId, data });
        if (data.state === 'queued' || data.state === 'running') timer = window.setTimeout(poll, 1200);
      } catch (cause) {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : 'Visibility scan unavailable.');
        timer = window.setTimeout(poll, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 10000);
      }
    }
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  }, [clipId]);
  return { data: result?.id === clipId ? result.data : undefined, error };
}

export default function ClipVisibilityPanel({ clips }: { clips: Clip[] }) {
  const [selection, setSelection] = useState('');
  const [frameIndex, setFrameIndex] = useState<number>();
  const clip = clips.find((item) => item.id === selection) ?? clips[0];
  const { data, error } = useClipVisibility(clip?.id ?? '');
  const video = useRef<HTMLVideoElement>(null);
  const frames = data?.frames ?? [];
  const index = frameIndex ?? Math.max(0, frames.findIndex((frame) => frame.possibleCover));
  const frame = frames[index];

  useEffect(() => { setFrameIndex(undefined); }, [clip?.id]);

  useEffect(() => {
    if (video.current && frame?.seconds != null) video.current.currentTime = frame.seconds;
  }, [frame]);

  if (!clip) return <p>Upload a CCTV recording to screen facial visibility.</p>;

  return <>
    <label>Recording <select value={clip.id} onChange={(event) => {
      setSelection(event.target.value);
    }}>{clips.map((item) => <option key={item.id} value={item.id}>{item.filename}</option>)}</select></label>
    {error && <p role="alert">{error}</p>}
    {data?.state === 'not scheduled' && <p>No scan is available. Uploads are screened when the optional model is installed and a worker slot is available.</p>}
    {data?.state === 'unavailable' && <p>{data.reason}</p>}
    {(data?.state === 'queued' || data?.state === 'running') && <p role="status">{data.state} · {data.sampled} sample frames processed</p>}
    <div className="clip-visibility-columns">
      <section><h2>Source playback</h2>
        {clip.previewReady
          ? <video key={clip.id} ref={video} src={clip.videoUrl} controls preload="metadata" style={{ width: '100%' }} />
          : <>
            {clip.posterUrl && <img src={clip.posterUrl} alt="Recording preview" style={{ width: '100%' }} />}
            <p>Playback is unavailable. Export a browser-compatible MP4 (H.264) from the recorder or use the available scan samples below.</p>
          </>}
        <div className="clip-visibility-timeline">{frames.map((item, i) => <button key={item.requestedFrame} type="button"
          aria-pressed={i === index} onClick={() => setFrameIndex(i)}>
          {item.seconds == null ? `Frame ${item.decodedFrame ?? item.requestedFrame}` : `${item.seconds.toFixed(2)} s`}
          {item.possibleCover ? ' · Review cover' : ''}
        </button>)}</div>
      </section>
      <section><h2>Head orientation</h2>
        {frame?.pose ? <dl>{Object.entries(frame.pose).map(([axis, degrees]) => <div key={axis}>
          <dt>{axis}</dt><dd>{degrees.toFixed(1)}°</dd>
        </div>)}</dl> : <p>Unavailable for this sample.</p>}
        <p>Angles are estimates relative to the camera. CCTV mode displays only screening observations.</p>
      </section>
      <section><h2>Region review</h2>
        {frame && <><p>{frame.status}</p>
          {frame.possibleCover && <p>Possible lower-face cover. Check the source frame. Shadows, compression and facial hair can trigger this cue.</p>}
          <dl>{Object.entries(frame.visibility).map(([region, status]) => <div key={region}><dt>{region}</dt><dd>{status}</dd></div>)}</dl>
        </>}
      </section>
    </div>
    <section className="clip-visibility-provenance"><h2>Source and limitations</h2>
      <p>Sampled frames only. Unknown regions need manual review. Playback seeking can differ slightly from the decoded sample.</p>
      {frame && <p>Requested frame {frame.requestedFrame} · Decoded frame {frame.decodedFrame ?? 'unavailable'}</p>}
      {data?.model && <details><summary>Model and evidence hashes</summary>
        <p>{data.model.name} {data.model.version} · {data.elapsedSeconds?.toFixed(2)} s processing</p>
        <p>Weights SHA-256 <code>{data.model.weightsSha256}</code></p>
        <p>Original SHA-256 <code>{data.sourceSha256}</code></p>
        <p>Analyzed file SHA-256 <code>{data.analyzedSha256}</code></p>
      </details>}
    </section>
  </>;
}
