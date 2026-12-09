// Invoked only after explicit confirmation by the Plasma theme picker.
// Theme JSON never supplies a download URL or destination.
import {FontInstaller} from '../../lib/services/fontInstaller.js';

const installer = new FontInstaller();
try {
    const result = await installer.install(ARGV);
    print(JSON.stringify({status: result.status}));
} catch (error) {
    print(JSON.stringify({status: 'failed', reason: error.message}));
} finally {
    installer.destroy();
}
