import { api } from './api.js';

const form = document.querySelector('#login-form');
const feedback = document.querySelector('#feedback');
form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  feedback.textContent = '';
  try {
    await api('login', 'POST', { password: form.elements.password.value });
    location.assign('/');
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
