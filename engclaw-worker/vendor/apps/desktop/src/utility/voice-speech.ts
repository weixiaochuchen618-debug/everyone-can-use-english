import { join } from 'node:path'
import type { KokoroLocation } from '../shared/practice-voice'
import { DEFAULT_KOKORO_FILES, type KokoroFiles } from './kokoro'
import { SpeechService, type Synthesizer } from './speech'

/**
 * One speech service per voice of the installed model, loaded on first use. Each has its own audio
 * cache folder, so the audio of one voice is never played or scored for another.
 */
export function speechPool(load: (files: KokoroFiles) => Promise<Synthesizer>) {
  const services = new Map<string, Promise<SpeechService>>()
  let folders = ''
  return (at: KokoroLocation): Promise<SpeechService> => {
    // A new model revision or folder retires every voice loaded from the old one.
    if (folders !== `${at.modelDir}|${at.cacheDir}`) {
      folders = `${at.modelDir}|${at.cacheDir}`
      services.clear()
    }
    const key = [at.voice, at.speed, at.voicePath ?? ''].join('|')
    let service = services.get(key)
    if (!service) {
      const created = load({
        dir: at.modelDir,
        ...DEFAULT_KOKORO_FILES,
        voice: at.voice,
        speed: at.speed,
        ...(at.voicePath ? { voicePath: at.voicePath } : {}),
      }).then((s) => new SpeechService(s, join(at.cacheDir, s.id.replace(/[^\w.-]+/g, '_'))))
      created.catch(() => services.get(key) === created && services.delete(key))
      services.set(key, created)
      service = created
    }
    return service
  }
}
