import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, CameraOff, Search } from 'lucide-react';
import { Modal } from '../ui/Modal';

type Detector = { detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>> };
type DetectorConstructor = {
    new (options: { formats: string[] }): Detector;
    getSupportedFormats(): Promise<string[]>;
};
type ScannerStatus = 'ready' | 'starting' | 'scanning' | 'unsupported' | 'denied' | 'error' | 'paused' | 'multiple';
const retailFormats = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar'];
const control = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[color:var(--border-color)] px-4 py-2 font-semibold disabled:opacity-50';
const detectorConstructor = () => (window as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
const supported = () => typeof window !== 'undefined' && window.isSecureContext && !!detectorConstructor() && !!navigator.mediaDevices?.getUserMedia;

/** Camera frames stay in the browser. A result is a lookup value, never an order action. */
export default function CameraBarcodeScanner({ onResult, onClose }: { onResult: (value: string) => void; onClose: () => void }) {
    const { t } = useTranslation();
    const manualId = useId();
    const [status, setStatus] = useState<ScannerStatus>(() => supported() ? 'ready' : 'unsupported');
    const [manual, setManual] = useState('');
    const video = useRef<HTMLVideoElement>(null);
    const stream = useRef<MediaStream | null>(null);
    const timer = useRef<number | undefined>(undefined);
    const generation = useRef(0);
    const active = useRef(false);
    const removeTrackListeners = useRef<() => void>(() => {});
    const callbacks = useRef({ onResult, onClose });
    useEffect(() => { callbacks.current = { onResult, onClose }; }, [onResult, onClose]);

    const stop = useCallback(() => {
        active.current = false;
        generation.current++;
        window.clearTimeout(timer.current);
        removeTrackListeners.current();
        removeTrackListeners.current = () => {};
        stream.current?.getTracks().forEach(track => track.stop());
        stream.current = null;
        if (video.current) { video.current.pause(); video.current.srcObject = null; }
    }, []);

    useEffect(() => {
        const onVisibility = () => {
            if (document.hidden && active.current) { stop(); setStatus('paused'); }
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => { document.removeEventListener('visibilitychange', onVisibility); stop(); };
    }, [stop]);

    const finish = (value: string) => {
        stop();
        callbacks.current.onResult(value);
        callbacks.current.onClose();
    };
    const close = () => { stop(); callbacks.current.onClose(); };
    const start = async () => {
        if (active.current) return;
        if (!supported()) { setStatus('unsupported'); return; }
        stop();
        const run = generation.current;
        active.current = true;
        setStatus('starting');
        try {
            const Constructor = detectorConstructor()!;
            const formats = (await Constructor.getSupportedFormats()).filter(format => retailFormats.includes(format));
            if (run !== generation.current) return;
            if (!formats.length) { stop(); setStatus('unsupported'); return; }
            const detector = new Constructor({ formats });
            const media = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
            // Permission prompts can resolve after a close, route change, or hidden tab.
            if (run !== generation.current || document.hidden || !video.current) { media.getTracks().forEach(track => track.stop()); return; }
            stream.current = media;
            const ended = () => { if (run === generation.current) { stop(); setStatus('paused'); } };
            media.getTracks().forEach(track => track.addEventListener('ended', ended));
            removeTrackListeners.current = () => media.getTracks().forEach(track => track.removeEventListener('ended', ended));
            video.current.srcObject = media;
            await video.current.play();
            if (run !== generation.current) return;
            setStatus('scanning');
            const scan = async () => {
                if (run !== generation.current || !video.current) return;
                try {
                    if (video.current.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
                        const results = await detector.detect(video.current);
                        if (run !== generation.current) return;
                        const values = [...new Set(results.map(result => result.rawValue.trim()).filter(value => value.length > 0 && value.length <= 120 && [...value].every(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)))];
                        if (values.length === 1) { finish(values[0]); return; }
                        setStatus(values.length > 1 ? 'multiple' : 'scanning');
                    }
                    timer.current = window.setTimeout(() => void scan(), 300);
                } catch {
                    if (run === generation.current) { stop(); setStatus('error'); }
                }
            };
            void scan();
        } catch (error) {
            if (run !== generation.current) return;
            stop();
            setStatus(error instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(error.name) ? 'denied' : 'error');
        }
    };
    const running = ['starting', 'scanning', 'multiple'].includes(status);
    return <Modal open onClose={close} title={t('scanner.action')} size="sm" closeLabel={t('scanner.close')}>
        <div className="space-y-4" data-camera-scanner>
            <p className="text-sm text-[color:var(--text-secondary)]">{t('scanner.privacy')}</p>
            <video ref={video} muted playsInline aria-label={t('scanner.preview')} className={`aspect-video w-full rounded-xl bg-black object-cover ${running ? '' : 'hidden'}`} />
            <p role="status" aria-live="polite">{t(`scanner.${status}`)}</p>
            {status !== 'unsupported' && <div className="flex flex-wrap gap-2">
                {!running && <button type="button" className={control} data-camera-start onClick={() => void start()}><Camera size={18} aria-hidden="true" />{t('scanner.start')}</button>}
                {running && <button type="button" className={control} data-camera-stop onClick={() => { stop(); setStatus('paused'); }}><CameraOff size={18} aria-hidden="true" />{t('scanner.stop')}</button>}
            </div>}
            <form className="space-y-2 border-t border-[color:var(--border-color)] pt-4" onSubmit={event => { event.preventDefault(); if (manual.trim()) finish(manual.trim()); }}>
                <label className="block font-semibold" htmlFor={manualId}>{t('scanner.manual')}</label>
                <input id={manualId} data-camera-manual type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={120} required value={manual} onChange={event => setManual(event.target.value)} className="min-h-11 w-full rounded-xl border border-[color:var(--border-color)] bg-[color:var(--bg-primary)] p-3" />
                <button type="submit" className={`${control} w-full`}><Search size={18} aria-hidden="true" />{t('scanner.lookup')}</button>
            </form>
        </div>
    </Modal>;
}
