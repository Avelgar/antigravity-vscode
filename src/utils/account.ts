import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { UserAccount } from '../types';

export function getOrCreateAccount(): UserAccount {
    const configPath = path.join(os.homedir(), '.antigravity_account.json');
    try {
        if (fs.existsSync(configPath)) {
            return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
        }
    } catch {}

    const newToken = 'usr_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);
    const newAccount: UserAccount = {
        user_token: newToken,
        username: os.userInfo().username || 'Developer'
    };
    try {
        fs.writeFileSync(configPath, JSON.stringify(newAccount, null, 2), 'utf-8');
    } catch {}
    return newAccount;
}