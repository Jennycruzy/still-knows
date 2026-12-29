// Every limit in one place. Nothing here is secret.
export const config = {
  // the agent
  steps_per_letter: 25,
  spend_per_letter: 0.03, // dollars
  spend_per_day_public: 0.25,
  no_credit_minutes: 10, // how long nothing new is started after the models' account has said it is empty
  sample_share_of_day: 0.5,
  seconds_per_letter: 180,
  model_seconds_per_call: 60,
  model_tokens_per_step: 1500,
  model_tokens_to_think: 3000,
  cost_when_not_told: 0.1,
  retries_on_failure: 1,
  tries_to_propose: 3,
  steps_kept_to_answer: 5, // with this many steps left it is told to answer now
  search_hits_max: 10,
  question_max_chars: 400,
  question_papers_shown: 5,
  question_fits: 0.6, // how much of what she asks about a paper must speak of, measured with questions that have an answer and questions that have none
  question_says_chars: 220,
  questions_by_meaning_per_day: 1000,
  search_words_max: 100, // a whole letter: its first lines are only addresses
  papers_to_start: 3,
  papers_to_start_chars: 6000,
  meaning_seconds_per_call: 15,
  meaning_seconds_to_look: 1.5, // someone is waiting, and it takes a tenth of this. Then it is asked once more
  meaning_seconds_in_all: 6, // both tries, and standing in line for them
  meaning_pieces_at_once: 90,
  meaning_piece_chars: 700,
  meaning_hits: 40,
  meaning_letters_alike: 0.5, // letters about one matter scored 0.51 to 0.66, and others up to 0.68, so it never decides alone

  // the way out to the services
  gateway_at_once: 12, // it turns the 17th away, and the calls that do not wait in our line need room too
  meaning_at_once: 5, // so a letter's many searches never crowd out the model
  gateway_tries: 6,
  gateway_wait_ms: 250, // twice as long each time

  // the checks
  quote_min_words: 6,
  owed_lookback_months: 18,
  owed_amount_tolerance: 0.25,
  owed_bill_max_age_months: 24, // an old bill never makes a new demand look right
  cancel_max_gap_months: 24,
  not_his_max_gap_months: 24,
  cancel_quiet_after_months: 12,
  cancel_quiet_max_months: 3,
  cancel_no_end_min_days: 60,
  coverage_gap_years: 2,
  second_reader_papers_max: 60,
  second_reader_near_papers: 5,
  second_reader_retries: 1,
  second_reader_chars_max: 80_000,
  second_reader_tokens: 400,
  why_max_chars: 140,

  // writing again
  chase_first_days: 14,
  chase_second_days: 14,
  chases_max: 2,
  chase_days_in_live_test: 1,
  two_weeks_days: 14,
  job_timeout_seconds: 300,

  // files
  file_mb: { family: 50, visit: 10 },
  files_per_intake: { family: Infinity, visit: 20 },
  ocr_pages_per_file: { family: 40, visit: 10 },
  sound_minutes: { family: 10, visit: 2 },
  voice_seconds_per_call: 60,
  voice_pause_ms: 1500,
  spoken_question_seconds: 60,
  spoken_question_mb: 2,
  spoken_questions_per_day: 100,
  read_aloud_chars: 1500,
  spoken_chars_per_day: 30_000,

  // the answer in the family's language
  turned_chars: 4000, // of sentences that are not on our list, for one letter
  turned_tokens: 1500,
  turned_calls: 3, // for one letter and language: the answer, a reply she changed, and once more

  zip_files: 20,
  zip_unpacked_mb: 25,
  reader_seconds_per_file: 90,
  reader_away_minutes: 1,
  reader_busy_tries: 60,
  reader_busy_wait_seconds: 2,
  reader_wake_seconds: 20, // the longest we wait to see it wake up, or come back clean
  beside_seconds: 15, // his own old file is opened there again beside the search, and it may take no longer than this
  beside_waits_seconds: 20, // nor stand in line longer than this. Then it is left out
  reader_stay_seconds: 5, // a letter opened there waits this long for the paper that goes with it, and then all is wiped
  reader_was_asleep_ms: 700, // awake it answers in a few hundredths of a second
  reader_way_out_ms: 2000, // it is turned down in a few hundredths of a second
  reader_text_max_chars: 2_000_000,
  salvage_min_words: 20,
  chunk_chars: 500,

  // the family's folder
  box_seconds_per_call: 60,
  box_items_per_page: 1000,
  box_pages_per_folder: 20,
  box_files_per_look: 40,
  box_name_chars: 80,
  note_max_kb: 64,
  note_lines_logged: 20,
  door_look_minutes: 5,
  door_look_again_seconds: 60, // when someone opens the page
  door_tries: 3,
  door_try_again_hours: 24,
  awake_minutes: 6,

  // visits
  visits_per_address_per_hour: 20,
  own_letters_per_visit: 2,
  letter_photos_per_visit: 4, // a photo is opened while the old paper is chosen, so another photo may take its place
  looks_again_per_letter: 2,
  visit_total_mb: 25,
  letter_photo_mb: 10,
  model_picture_mb: 4,
  digs_at_once: 3,
  dig_waits_for_page_seconds: 10,
  visit_kept_minutes: 60,
  clear_out_minutes: 10,

  log_account_digits_shown: 2,
  keepsakes_per_closed_case: 1,
  keepsake_after_seconds: 60,
  keepsake_max_chars: 300,
  mail_poll_seconds_open_page: 60,
  mail_poll_seconds_expecting: 3,
  mail_expecting_seconds: 60,
  mail_page_wait_seconds: 2, // she is not kept waiting for the mail longer than this
  company_plays_per_case: 10,
  small_call_dollars: 0.02,
  mail_unsure_seconds: 120,
  mail_again_seconds: 45, // when the mail was turned away
  mail_again_tries: 5,
  mail_seconds_per_call: 20,
  mail_per_page: 50,
  mail_pages: 20,
  mail_kept_in_mind: 500,
  mail_looks_back_days: 14, // for letters the family sends on
  mail_letters_each: 5,
  mail_logo_kb: 15,
  knock_minutes_old: 5,
  knock_first_seconds: 5,
  tick_seconds: 5, // how often we notice that we are awake
  nap_seconds: 20, // a longer gap than this means the machine slept
  knock_mb: 2,
  message_max_chars: 20_000,
  reply_max_chars: 4000,
  black_out_boxes: 60,
  black_out_seconds: 60,
};
