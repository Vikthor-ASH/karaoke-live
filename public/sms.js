import { $, api, busy } from './common.js';
$('f').onsubmit = (e) => {
  e.preventDefault();
  busy(e.submitter, $('r'), async () => {
    await api('admin/sms-setup', { pin: $('pin').value });
    $('r').className = 'bine';
    $('r').textContent = 'Gata. Trimite ACUM de pe alt telefon, ca să verifici.';
  });
};
