package in.whiteboard.service;

import in.whiteboard.entity.Account;
import in.whiteboard.repository.AccountRepository;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.core.userdetails.*;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class AccountService implements UserDetailsService {
    private final AccountRepository accounts;
    private final PasswordEncoder passwords;

    public AccountService(AccountRepository accounts, PasswordEncoder passwords) {
        this.accounts = accounts;
        this.passwords = passwords;
    }

    private String normalize(String username) {
        return username == null ? "" : username.strip().toLowerCase(Locale.ROOT);
    }

    @Transactional
    public String register(String username, String name, String password) {
        String login = normalize(username);
        if (!login.matches("[a-z0-9_.-]{3,32}"))
            throw new IllegalArgumentException("Use 3–32 letters, numbers, dots, hyphens or underscores.");
        if (name == null || name.isBlank() || name.strip().length() > 28)
            throw new IllegalArgumentException("Use a display name of 1–28 characters.");
        if (password == null || password.length() < 8
                || password.getBytes(StandardCharsets.UTF_8).length > 72)
            throw new IllegalArgumentException("Use at least 8 characters and at most 72 bytes for the password.");

        Account account = new Account(login, name.strip(), passwords.encode(password));
        try {
            return accounts.saveAndFlush(account).getId();
        } catch (DataIntegrityViolationException ex) {
            // The unique username constraint also covers simultaneous registrations.
            throw new IllegalArgumentException("Username already in use.", ex);
        }
    }

    public Account profile(String id) {
        return accounts.findById(id).orElseThrow(MembershipService::denied);
    }

    @Transactional
    public void rename(String id, String name) {
        if (name == null || name.isBlank() || name.strip().length() > 28)
            throw new IllegalArgumentException("Use a display name of 1–28 characters.");
        profile(id).rename(name.strip());
    }

    @Override
    // One projection or lookup needs no multi-statement transaction.
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.SUPPORTS, readOnly = true)
    public UserDetails loadUserByUsername(String username) {
        Account account = accounts.findByUsername(normalize(username))
                .orElseThrow(() -> new UsernameNotFoundException("Unknown account"));
        return User.withUsername(account.getId()).password(account.getPasswordHash())
                .roles("USER").build();
    }
}
