/**
 * Client-side Validation & Normalization Helpers
 */

export function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase();
}

export function normalizePhone(phone) {
  const raw = String(phone || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (raw.startsWith('+')) {
    return `+${digits}`;
  }
  // If a standard 10-digit local number is entered without country code, keep normalized 10 digits
  // or if it includes country code (11-15 digits), prefix +
  return digits.length > 10 ? `+${digits}` : digits;
}

export function detectLoginIdentifierType(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return 'unknown';
  if (trimmed.includes('@')) return 'email';
  const stripped = trimmed.replace(/[\s\-().+]/g, '');
  if (/^\d{7,15}$/.test(stripped)) return 'phone';
  return 'username';
}

export function validateEmail(email) {
  const val = String(email || '').trim();
  if (!val) return 'Email address is required.';
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!re.test(val)) return 'Please enter a valid email address.';
  return null;
}

export function validateUsername(username) {
  const val = normalizeUsername(username);
  if (!val) return 'Username is required.';
  if (val.length < 3 || val.length > 24) {
    return 'Username must be between 3 and 24 characters.';
  }
  if (!/^[a-z][a-z0-9_]*$/.test(val)) {
    return 'Username must start with a letter and use only lowercase letters, numbers, or underscores.';
  }
  return null;
}

export function validatePhone(phone, required = true) {
  const raw = String(phone || '').trim();
  if (!raw) {
    return required ? 'Phone number is required.' : null;
  }
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    return 'Enter a valid phone number (10 to 15 digits, optional + country code).';
  }
  return null;
}

export function validateFullName(name) {
  const val = String(name || '').trim();
  if (!val) return 'Full name is required.';
  if (val.length < 2 || val.length > 80) {
    return 'Full name must be between 2 and 80 characters.';
  }
  return null;
}

export function validatePassword(password) {
  const val = String(password || '');
  if (!val) return 'Password is required.';
  if (val.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[A-Za-z]/.test(val) || !/\d/.test(val)) {
    return 'Password must contain at least one letter and one number.';
  }
  return null;
}

export function validateAmount(amount, label = 'Amount') {
  const num = Number(amount);
  if (amount === '' || amount === null || amount === undefined || Number.isNaN(num)) {
    return `${label} is required.`;
  }
  if (num <= 0) return `${label} must be greater than 0.`;
  if (num > 1000000000) return `${label} exceeds the maximum allowed limit.`;
  return null;
}

export function validateDate(dateStr, label = 'Date', required = true) {
  const val = String(dateStr || '').trim();
  if (!val) return required ? `${label} is required.` : null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return `Please enter a valid ${label.toLowerCase()}.`;
  return null;
}

export function validateTransactionInput(data) {
  const errors = {};
  if (!['income', 'expense'].includes(data.type)) {
    errors.type = 'Transaction type must be income or expense.';
  }
  const amountErr = validateAmount(data.amount, 'Amount');
  if (amountErr) errors.amount = amountErr;

  if (!data.categoryId || !data.categoryName) {
    errors.category = 'Please select a category.';
  }
  const desc = String(data.description || '').trim();
  if (!desc) {
    errors.description = 'Description is required.';
  } else if (desc.length > 200) {
    errors.description = 'Description must be 200 characters or fewer.';
  }

  const dateErr = validateDate(data.date, 'Date', true);
  if (dateErr) errors.date = dateErr;

  return {
    valid: Object.keys(errors).length === 0,
    errors
  };
}

export function validateLoanInput(data) {
  const errors = {};
  if (!['borrowed', 'lent'].includes(data.type)) {
    errors.type = 'Loan type must be borrowed or lent.';
  }
  if (!String(data.personName || '').trim()) {
    errors.personName = "Person's name is required.";
  }
  const phoneErr = validatePhone(data.phoneNumber, false);
  if (phoneErr) errors.phoneNumber = phoneErr;

  const amountErr = validateAmount(data.originalAmount, 'Amount');
  if (amountErr) errors.originalAmount = amountErr;

  const dateErr = validateDate(data.date, 'Transaction date', true);
  if (dateErr) errors.date = dateErr;

  const dueErr = validateDate(data.dueDate, 'Due date', false);
  if (dueErr) errors.dueDate = dueErr;

  if (data.dueDate && data.date && data.dueDate < data.date) {
    errors.dueDate = 'Due date cannot be earlier than the transaction date.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors
  };
}
