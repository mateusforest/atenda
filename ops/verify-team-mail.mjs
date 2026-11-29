import {verifyTeamMail} from '../lib/notification-email.mjs';

// Uses only the environment of this process. The SMTP check connects and authenticates without sending a message.
const result=await verifyTeamMail();
console.log(JSON.stringify(result));
if(result.authentication!=='verified')process.exitCode=1;
