import { createMediaImportHandler } from './handler.ts'

Deno.serve(createMediaImportHandler(name => Deno.env.get(name)))
