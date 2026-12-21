package in.whiteboard.security;

import jakarta.servlet.DispatcherType;
import org.springframework.context.annotation.*;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.LoginUrlAuthenticationEntryPoint;

@Configuration
public class SecurityConfig {
    @Bean
    PasswordEncoder passwords() {
        return new BCryptPasswordEncoder(11);
    }

    @Bean
    SecurityFilterChain security(HttpSecurity http, UserDetailsService accounts,
                                 PasswordEncoder passwords) throws Exception {
        var provider = new DaoAuthenticationProvider(accounts);
        provider.setPasswordEncoder(passwords);
        provider.setForcePrincipalAsString(true); // AccountService supplies the UUID.
        var login = new LoginUrlAuthenticationEntryPoint("/login");
        return http.authenticationProvider(provider)
                .authorizeHttpRequests(auth -> auth
                        // Initial requests still authenticate. Completing an approved SSE
                        // response after logout must not start a second login challenge.
                        .dispatcherTypeMatchers(DispatcherType.ERROR, DispatcherType.ASYNC).permitAll()
                        .requestMatchers("/login", "/register", "/css/**", "/js/**",
                                "/images/**", "/vendor/**", "/favicon.ico").permitAll()
                        .anyRequest().authenticated())
                .formLogin(form -> form.loginPage("/login").defaultSuccessUrl("/dashboard", false))
                .logout(logout -> logout.logoutSuccessUrl("/login?logout"))
                .exceptionHandling(errors -> errors.authenticationEntryPoint((req, res, ex) -> {
                    if (req.getRequestURI().startsWith(req.getContextPath() + "/api/"))
                        res.setStatus(401);
                    else login.commence(req, res, ex);
                }))
                .build(); // Spring Security's session-based CSRF protection is enabled by default.
    }
}
