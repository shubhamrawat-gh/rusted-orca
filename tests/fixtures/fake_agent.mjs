import readline from 'node:readline';

const promptArg = process.argv.slice(2).join(' ').trim();
const mode = process.env.KEEL_FAKE_MODE || 'full';

process.stdout.write('\x1b]0;\u280b Working on ' + (promptArg || 'task') + '\x07');
process.stdout.write('Thinking through step 1\n');

if (mode === 'oneshot') {
  setTimeout(() => {
    process.stdout.write('\x1b]0;\u25c7 Done\x07');
    process.stdout.write('\x1b]777;notify;Fake Agent;Completed ' + (promptArg || 'task') + '\x07');
    setTimeout(() => process.exit(0), 60);
  }, 80);
} else {
  setTimeout(() => {
    process.stdout.write('\x1b]9;Permission required to apply edit\x07');
    // Duplicate permission frame should not re-notify.
    process.stdout.write('\x1b]9;Permission required to apply edit\x07');
    process.stdout.write('Allow edit? [y/n]: ');

    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.once('line', () => {
      process.stdout.write('Editing src/main.rs\n');
      process.stdout.write('\x1b]0;\u280f Applying changes\x07');
      setTimeout(() => {
        process.stdout.write('\x1b]0;\u25c7 Ready\x07');
        process.stdout.write('\x1b]777;notify;Mock Agent;All checks passed\x07');
        setTimeout(() => {
          rl.close();
          process.exit(0);
        }, 60);
      }, 80);
    });
  }, 80);
}
