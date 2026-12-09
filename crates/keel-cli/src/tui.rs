use std::io::{self, IsTerminal};
use std::time::Instant;

use crossterm::{
    event::{self, Event, KeyCode, KeyEventKind, KeyModifiers},
    execute,
    terminal::{self, EnterAlternateScreen, LeaveAlternateScreen},
};
use ratatui::{
    backend::CrosstermBackend, layout::Rect, text::Text, widgets::Paragraph, Terminal,
    TerminalOptions, Viewport,
};

struct Screen;

impl Screen {
    fn enter() -> io::Result<Self> {
        terminal::enable_raw_mode()?;
        let screen = Self;
        execute!(io::stdout(), EnterAlternateScreen)?;
        Ok(screen)
    }
}

impl Drop for Screen {
    fn drop(&mut self) {
        let _ = terminal::disable_raw_mode();
        let _ = execute!(io::stdout(), LeaveAlternateScreen);
    }
}

type Console = Terminal<CrosstermBackend<io::Stdout>>;

fn viewport(cols: u16, rows: u16) -> Rect {
    Rect::new(0, 0, cols.min(400), rows.min(120))
}

fn console(area: Rect) -> io::Result<Console> {
    Terminal::with_options(
        CrosstermBackend::new(io::stdout()),
        TerminalOptions {
            viewport: Viewport::Fixed(area),
        },
    )
}

fn draw(terminal: &mut Console) -> io::Result<()> {
    terminal.draw(|frame| {
        frame.render_widget(
            Paragraph::new(Text::from("Keel\n\nEsc  Quit")),
            frame.area(),
        );
    })?;
    Ok(())
}

pub fn run() -> io::Result<()> {
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() {
        return Err(io::Error::new(
            io::ErrorKind::NotConnected,
            "Interactive Keel requires a terminal. Use keel --help for commands.",
        ));
    }
    let _screen = Screen::enter()?;
    let (cols, rows) = terminal::size()?;
    let mut terminal = console(viewport(cols, rows))?;
    draw(&mut terminal)?;
    loop {
        match event::read()? {
            Event::Key(key)
                if key.kind == KeyEventKind::Press
                    && (matches!(key.code, KeyCode::Esc | KeyCode::Char('q'))
                        || (key.code == KeyCode::Char('c')
                            && key.modifiers.contains(KeyModifiers::CONTROL))) =>
            {
                return Ok(());
            }
            Event::Resize(cols, rows) => {
                terminal.resize(viewport(cols, rows))?;
                draw(&mut terminal)?;
            }
            _ => {}
        }
    }
}

pub fn benchmark(started: Instant) -> io::Result<()> {
    let interactive = io::stdin().is_terminal() && io::stdout().is_terminal();
    let _screen = interactive.then(Screen::enter).transpose()?;
    let (cols, rows) = if interactive {
        terminal::size()?
    } else {
        (80, 24)
    };
    let mut terminal = console(viewport(cols, rows))?;
    draw(&mut terminal)?;
    eprintln!("first_frame_us={}", started.elapsed().as_micros());
    Ok(())
}
