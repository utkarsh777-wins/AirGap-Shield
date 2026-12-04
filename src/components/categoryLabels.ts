import type { RedactionCategory } from '../core/audit'

export const labels: Record<RedactionCategory, string> = {
  'api-key': 'API key', jwt: 'JWT', env: 'Credential assignment', entropy: 'High entropy',
  'discord-token': 'Discord token', 'credit-card': 'Payment card', aadhaar: 'Aadhaar', pan: 'PAN',
  upi: 'UPI', email: 'Email', ipv4: 'IPv4', ipv6: 'IPv6', otp: 'OTP', phone: 'Phone',
  'call-banner': 'Call notification', name: 'Name', 'id-number': 'ID number', dob: 'Date of birth',
  'expiry-date': 'Expiry date', address: 'Address', discord: 'Discord identifier',
  face: 'Face', custom: 'Custom rule', unreadable: 'Unreadable region', 'private-key': 'Private key',
}
