// One JSON request on stdin. Return metadata and optional binary WAV in a single frame.
import {readFileSync} from 'node:fs'
import {plan,render} from './compose.mjs'
const {text, previous} = JSON.parse(readFileSync(0, 'utf8'))
const reply = plan(text, previous)
process.stdout.write(JSON.stringify(reply) + '\n')
if (reply.take) process.stdout.write(render(reply.take))
