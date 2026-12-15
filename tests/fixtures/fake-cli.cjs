// Faux exécutable pour tests/cosintCli.test.ts, lancé par `node fake-cli.cjs <mode> …`.
// Il imite les comportements de la CLI Python dont dépend runCli / findPython.
'use strict'

const mode = process.argv[2]
const rest = process.argv.slice(3)

switch (mode) {
  case 'exit':
    process.stdout.write('sortie standard\n')
    process.stderr.write('erreur standard\n')
    process.exit(Number(rest[0] ?? 0))
    break
  case 'echo-args':
    process.stdout.write(JSON.stringify(rest))
    break
  case 'env':
    process.stdout.write(JSON.stringify(process.env))
    break
  case 'stderr-lines':
    // Lignes coupées au milieu (et une séquence UTF-8 coupée) entre deux écritures.
    process.stderr.write('[cosint] mod_a: start\r\n[cosint] mod_')
    setTimeout(() => {
      process.stderr.write(Buffer.from('a: ok é\n', 'utf8').subarray(0, 7))
      setTimeout(() => {
        process.stderr.write(Buffer.from('a: ok é\n', 'utf8').subarray(7))
        process.stderr.write('dernière ligne sans saut')
      }, 20)
    }, 20)
    break
  case 'sleep':
    process.stderr.write('en attente\n')
    setInterval(() => undefined, 1000)
    break
  case 'flood': {
    const chunk = 'x'.repeat(64 * 1024)
    const write = () => {
      while (process.stdout.write(chunk)) {
        /* remplit le tube */
      }
      process.stdout.once('drain', write)
    }
    write()
    setInterval(() => undefined, 1000)
    break
  }
  case 'python': {
    // `node fake-cli.cjs python <version> -c "import sys;print(sys.version)"`
    if (rest[1] === '-c') {
      process.stdout.write(`${rest[0]} (main, fake) [fake]\n`)
      process.exit(0)
    }
    process.exit(2)
    break
  }
  default:
    process.stderr.write(`mode inconnu: ${String(mode)}\n`)
    process.exit(9)
}
