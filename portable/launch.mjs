import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
Object.assign(process.env,{RULES_ONLY:'1',GAME_AGENT:'',TEST_SPEED:'1',PORT:'5186'})
await import('./server.ts')
